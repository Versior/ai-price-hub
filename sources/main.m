#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <execinfo.h>
#import <math.h>
#import <stdlib.h>

static void HubUncaughtHandler(NSException *exception) {
    fprintf(stderr, "UNCAUGHT: %s\n%s\n",
            exception.name.UTF8String ?: "?",
            exception.reason.UTF8String ?: "?");
    void *frames[64];
    int count = backtrace(frames, 64);
    backtrace_symbols_fd(frames, count, 2);
}

static NSString *const kUA =
    @"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    @"(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

static NSString *const kSafariUA =
    @"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 "
    @"(KHTML, like Gecko) Version/18.1 Safari/605.1.15";

static const NSTimeInterval kAggCooldownSeconds = 600.0;
static const NSTimeInterval kSearchCacheTTL = 180.0;
static const NSTimeInterval kBusinessCacheTTL = 180.0;
static const NSTimeInterval kPriceaiSnapshotTTL = 300.0;

// 单条实价核验五重防封护盾动态参数（带硬性安全下限，防止拉黑 IP）
static NSTimeInterval gVerifyMinGapSameHost = 8.0;          // 最低锁定 6s
static const NSTimeInterval kVerifyMinGapGlobal = 3.0;
static NSInteger gVerifyMaxPerHost10Min = 5;                // 范围 1..6
static const NSInteger kVerifyMaxPerHostHour = 15;
static NSTimeInterval gVerifyCacheTTL = 1800.0;             // 默认 30 分钟实价缓存
static const NSTimeInterval kVerifyWafCooldown = 3600.0;    // 60 分钟 WAF 熔断冷却

// 运行时用户设置（数据源开关、翻页深度、代理配置）
static NSMutableDictionary<NSString *, NSNumber *> *gEnabledSources = nil;
static NSInteger gMaxPages = 3;
static NSString *gProxyMode = @"system";
static NSString *gProxyURL = @"";
static NSURLSession *gActiveSession = nil;
static NSLock *gConfigLock = nil;

static void InitRuntimeConfig(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        gConfigLock = [NSLock new];
        gEnabledSources = [@{
            @"cardnav": @YES,
            @"ldxp": @YES,
            @"lowb": @YES,
            @"aiprobe": @YES,
            @"priceai": @YES,
            @"shuka": @YES,
            @"business": @YES,
        } mutableCopy];
    });
}

static BOOL IsSourceEnabled(NSString *name) {
    InitRuntimeConfig();
    [gConfigLock lock];
    NSNumber *v = gEnabledSources[name];
    BOOL enabled = (v == nil) ? YES : v.boolValue;
    [gConfigLock unlock];
    return enabled;
}

static NSInteger CurrentMaxPages(void) {
    InitRuntimeConfig();
    [gConfigLock lock];
    NSInteger p = gMaxPages;
    [gConfigLock unlock];
    return MAX(1, MIN(5, p));
}

#pragma mark - 持久化缓存目录与 JSON 读写

static NSString *HubCacheDir(void) {
    static NSString *dir = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        NSArray *paths = NSSearchPathForDirectoriesInDomains(NSCachesDirectory, NSUserDomainMask, YES);
        NSString *base = paths.firstObject ?: NSTemporaryDirectory();
        dir = [base stringByAppendingPathComponent:@"com.axoxe.ai-price-hub"];
        [[NSFileManager defaultManager] createDirectoryAtPath:dir
                                  withIntermediateDirectories:YES
                                                   attributes:nil
                                                        error:nil];
    });
    return dir;
}

static id ReadJSONFile(NSString *filename) {
    NSString *path = [HubCacheDir() stringByAppendingPathComponent:filename];
    NSData *data = [NSData dataWithContentsOfFile:path];
    if (!data.length) return nil;
    return [NSJSONSerialization JSONObjectWithData:data options:NSJSONReadingMutableContainers error:nil];
}

static void WriteJSONFile(NSString *filename, id obj) {
    if (!obj) return;
    NSData *data = [NSJSONSerialization dataWithJSONObject:obj options:0 error:nil];
    if (!data) return;
    NSString *path = [HubCacheDir() stringByAppendingPathComponent:filename];
    [data writeToFile:path atomically:YES];
}

#pragma mark - 聚合站限流防护

static NSMutableDictionary<NSString *, NSDate *> *gCooldown = nil;
static NSMutableDictionary<NSString *, NSDate *> *gLastHit = nil;
static NSMutableDictionary<NSString *, dispatch_queue_t> *gHostQueues = nil;
static NSLock *gStateLock = nil;

static void InitThrottleState(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        gCooldown = [NSMutableDictionary dictionary];
        gLastHit = [NSMutableDictionary dictionary];
        gHostQueues = [NSMutableDictionary dictionary];
        gStateLock = [NSLock new];
    });
}

static dispatch_queue_t QueueForHost(NSString *host) {
    InitThrottleState();
    [gStateLock lock];
    dispatch_queue_t q = gHostQueues[host];
    if (!q) {
        NSString *label = [NSString stringWithFormat:@"com.axoxe.hub.host.%@", host ?: @"default"];
        dispatch_queue_attr_t attr = dispatch_queue_attr_make_with_qos_class(
            DISPATCH_QUEUE_SERIAL, QOS_CLASS_UTILITY, 0);
        q = dispatch_queue_create(label.UTF8String, attr);
        gHostQueues[host] = q;
    }
    [gStateLock unlock];
    return q;
}

static NSTimeInterval CooldownRemaining(NSString *host) {
    InitThrottleState();
    if (!host.length) return 0;
    [gStateLock lock];
    NSDate *cool = gCooldown[host];
    NSTimeInterval remain = 0;
    if (cool) {
        NSTimeInterval elapsed = [[NSDate date] timeIntervalSinceDate:cool];
        if (elapsed < kAggCooldownSeconds) {
            remain = kAggCooldownSeconds - elapsed;
        } else {
            [gCooldown removeObjectForKey:host];
        }
    }
    [gStateLock unlock];
    return remain;
}

static void MarkHostCooldown(NSString *host) {
    InitThrottleState();
    if (!host.length) return;
    [gStateLock lock];
    gCooldown[host] = [NSDate date];
    [gStateLock unlock];
}

static NSDictionary *AggCooldownSnapshot(void) {
    InitThrottleState();
    NSMutableDictionary *out = [NSMutableDictionary dictionary];
    [gStateLock lock];
    NSDate *now = [NSDate date];
    for (NSString *host in gCooldown.allKeys) {
        NSTimeInterval elapsed = [now timeIntervalSinceDate:gCooldown[host]];
        if (elapsed < kAggCooldownSeconds) {
            out[host] = @((NSInteger)ceil(kAggCooldownSeconds - elapsed));
        }
    }
    [gStateLock unlock];
    return out;
}

static NSURLSession *BuildURLSessionLocked(void) {
    NSURLSessionConfiguration *config = [NSURLSessionConfiguration defaultSessionConfiguration];
    config.timeoutIntervalForRequest = 30;
    config.waitsForConnectivity = NO;
    config.timeoutIntervalForResource = 90;
    config.HTTPAdditionalHeaders = @{
        @"User-Agent": kUA,
        @"Accept": @"application/json, text/html;q=0.9, */*;q=0.8",
        @"Accept-Language": @"zh-CN,zh;q=0.9",
    };
    if ([gProxyMode isEqualToString:@"custom"] && gProxyURL.length > 0) {
        NSURL *pu = [NSURL URLWithString:gProxyURL];
        if (pu.host.length > 0 && pu.port) {
            config.connectionProxyDictionary = @{
                (NSString *)kCFNetworkProxiesHTTPEnable: @YES,
                (NSString *)kCFNetworkProxiesHTTPProxy: pu.host,
                (NSString *)kCFNetworkProxiesHTTPPort: pu.port,
                (NSString *)kCFNetworkProxiesHTTPSEnable: @YES,
                (NSString *)kCFNetworkProxiesHTTPSProxy: pu.host,
                (NSString *)kCFNetworkProxiesHTTPSPort: pu.port,
            };
        }
    }
    return [NSURLSession sessionWithConfiguration:config];
}

static NSURLSession *HubSession(void) {
    InitRuntimeConfig();
    [gConfigLock lock];
    if (!gActiveSession) gActiveSession = BuildURLSessionLocked();
    NSURLSession *s = gActiveSession;
    [gConfigLock unlock];
    return s;
}

static void ApplyRuntimeSettings(NSDictionary *dict) {
    if (![dict isKindOfClass:[NSDictionary class]]) return;
    InitRuntimeConfig();
    [gConfigLock lock];
    if ([dict[@"sources"] isKindOfClass:[NSDictionary class]]) {
        NSDictionary *srcs = dict[@"sources"];
        for (NSString *k in @[@"cardnav", @"ldxp", @"lowb", @"aiprobe", @"priceai", @"shuka", @"business"]) {
            if (srcs[k] != nil) gEnabledSources[k] = @([srcs[k] boolValue]);
        }
    }
    if ([dict[@"maxPages"] isKindOfClass:[NSNumber class]]) {
        gMaxPages = MAX(1, MIN(5, [dict[@"maxPages"] integerValue]));
    }
    if ([dict[@"verifyGapSec"] isKindOfClass:[NSNumber class]]) {
        gVerifyMinGapSameHost = MAX(6.0, MIN(30.0, [dict[@"verifyGapSec"] doubleValue]));
    }
    if ([dict[@"verifyMaxPer10m"] isKindOfClass:[NSNumber class]]) {
        gVerifyMaxPerHost10Min = MAX(1, MIN(6, [dict[@"verifyMaxPer10m"] integerValue]));
    }
    if ([dict[@"verifyCacheMin"] isKindOfClass:[NSNumber class]]) {
        gVerifyCacheTTL = MAX(600.0, MIN(7200.0, [dict[@"verifyCacheMin"] doubleValue] * 60.0));
    }
    NSString *newMode = [dict[@"proxyMode"] isKindOfClass:[NSString class]] ? dict[@"proxyMode"] : gProxyMode;
    NSString *newURL = [dict[@"proxyUrl"] isKindOfClass:[NSString class]] ? dict[@"proxyUrl"] : gProxyURL;
    if (![newMode isEqualToString:gProxyMode] || ![newURL isEqualToString:gProxyURL]) {
        gProxyMode = [newMode copy];
        gProxyURL = [newURL copy];
        [gActiveSession finishTasksAndInvalidate];
        gActiveSession = BuildURLSessionLocked();
    }
    [gConfigLock unlock];
}

typedef void (^HubDataBlock)(NSData *data, NSError *error);

static NSError *ThrottledError(NSInteger code, NSTimeInterval cooldownRemain) {
    NSInteger secs = (NSInteger)ceil(cooldownRemain > 0 ? cooldownRemain : kAggCooldownSeconds);
    return [NSError errorWithDomain:@"hub"
                               code:code
                           userInfo:@{@"throttled": @YES, @"cooldown": @(secs)}];
}

static NSString *ErrorSummary(NSError *error) {
    if (!error) return @"";
    if ([error.userInfo[@"throttled"] boolValue]) return @"";
    if ([error.domain isEqualToString:NSURLErrorDomain]) {
        switch (error.code) {
            case NSURLErrorTimedOut:
                return @"请求超时";
            case NSURLErrorCannotConnectToHost:
            case NSURLErrorNotConnectedToInternet:
            case NSURLErrorNetworkConnectionLost:
            case NSURLErrorCannotFindHost:
                return @"网络或代理连接失败";
            default:
                return error.localizedDescription ?: @"网络错误";
        }
    }
    if ([error.domain isEqualToString:@"hub"] && error.code >= 400) {
        return [NSString stringWithFormat:@"HTTP %ld", (long)error.code];
    }
    return error.localizedDescription ?: @"请求失败";
}

/// 聚合站请求：同域名严格串行 + 最小间隔，在独立后台串行队列执行，绝不阻塞主线程。
static void HTTPGet(NSString *urlString, NSTimeInterval timeout, HubDataBlock done) {
    NSURL *url = [NSURL URLWithString:urlString];
    if (!url || !url.host.length) {
        done(nil, [NSError errorWithDomain:@"hub" code:-1
                                  userInfo:@{NSLocalizedDescriptionKey: @"无效链接"}]);
        return;
    }
    NSString *host = url.host.lowercaseString;
    NSTimeInterval remain = CooldownRemaining(host);
    if (remain > 0) {
        done(nil, ThrottledError(429, remain));
        return;
    }

    NSTimeInterval minGap = 1.5;
    if ([host containsString:@"cardnav"] || [host containsString:@"priceai"] ||
        [host containsString:@"lowb"] || [host containsString:@"shukaplanet"] ||
        [host isEqualToString:@"t.me"]) {
        minGap = 2.0;
    }

    dispatch_async(QueueForHost(host), ^{
        NSTimeInterval queuedRemain = CooldownRemaining(host);
        if (queuedRemain > 0) {
            done(nil, ThrottledError(429, queuedRemain));
            return;
        }

        [gStateLock lock];
        NSDate *last = gLastHit[host];
        [gStateLock unlock];

        NSDate *now = [NSDate date];
        if (last) {
            NSTimeInterval gap = [now timeIntervalSinceDate:last];
            if (gap < minGap) {
                [NSThread sleepForTimeInterval:minGap - gap];
                now = [NSDate date];
            }
        }

        NSTimeInterval afterSleepRemain = CooldownRemaining(host);
        if (afterSleepRemain > 0) {
            done(nil, ThrottledError(429, afterSleepRemain));
            return;
        }

        [gStateLock lock];
        gLastHit[host] = now;
        [gStateLock unlock];

        NSMutableURLRequest *req =
            [NSMutableURLRequest requestWithURL:url
                                    cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                timeoutInterval:timeout];
        [[HubSession() dataTaskWithRequest:req
                         completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
            if (error) {
                done(nil, error);
                return;
            }
            NSInteger code = [(NSHTTPURLResponse *)response statusCode];
            if (code == 428 || code == 429 || code == 403) {
                MarkHostCooldown(host);
                done(nil, ThrottledError(code, kAggCooldownSeconds));
                return;
            }
            if (code >= 400) {
                done(nil, [NSError errorWithDomain:@"hub"
                                              code:code
                                          userInfo:@{NSLocalizedDescriptionKey:
                                                     [NSString stringWithFormat:@"HTTP %ld", (long)code]}]);
                return;
            }
            done(data, nil);
        }] resume];
    });
}

#pragma mark - 文本、时间与基础解析

static NSString *PercentEncode(NSString *text) {
    return [text stringByAddingPercentEncodingWithAllowedCharacters:
                 [NSCharacterSet URLQueryAllowedCharacterSet]] ?: text;
}

static NSString *Tidy(NSString *text) {
    if (!text) return @"";
    NSString *collapsed =
        [text stringByReplacingOccurrencesOfString:@"\\s+"
                                        withString:@" "
                                           options:NSRegularExpressionSearch
                                             range:NSMakeRange(0, text.length)];
    return [collapsed stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
}

static NSString *NormalizeOfferURL(NSString *urlString) {
    if (![urlString isKindOfClass:[NSString class]]) return @"";
    NSString *link = [urlString stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if ([link containsString:@"utm_"]) {
        link = [[link componentsSeparatedByString:@"?"] firstObject] ?: link;
    }
    return link;
}

static NSString *StampFromDate(NSDate *date) {
    static NSDateFormatter *formatter;
    static NSLock *fmtLock;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        formatter = [NSDateFormatter new];
        formatter.dateFormat = @"yyyy-MM-dd HH:mm:ss";
        formatter.timeZone = [NSTimeZone localTimeZone];
        fmtLock = [NSLock new];
    });
    [fmtLock lock];
    NSString *s = [formatter stringFromDate:date ?: [NSDate date]];
    [fmtLock unlock];
    return s;
}

/// 将 ISO-8601 (UTC/带时区) 或本地时间字符串统一转换为本地时间文本 + Unix 秒时间戳
static NSInteger ParseTimestamp(id raw, NSString * __autoreleasing *localOut) {
    if (![raw isKindOfClass:[NSString class]] || ![raw length]) {
        if (localOut) *localOut = @"";
        return 0;
    }
    NSString *str = [(NSString *)raw stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];

    static NSISO8601DateFormatter *isoFrac;
    static NSISO8601DateFormatter *isoPlain;
    static NSDateFormatter *localFmtFull;
    static NSDateFormatter *localFmtShort;
    static NSDateFormatter *outFmt;
    static NSLock *tsLock;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        isoFrac = [NSISO8601DateFormatter new];
        isoFrac.formatOptions = NSISO8601DateFormatWithInternetDateTime | NSISO8601DateFormatWithFractionalSeconds;
        isoPlain = [NSISO8601DateFormatter new];
        isoPlain.formatOptions = NSISO8601DateFormatWithInternetDateTime;
        localFmtFull = [NSDateFormatter new];
        localFmtFull.dateFormat = @"yyyy-MM-dd HH:mm:ss";
        localFmtFull.timeZone = [NSTimeZone localTimeZone];
        localFmtShort = [NSDateFormatter new];
        localFmtShort.dateFormat = @"yyyy-MM-dd HH:mm";
        localFmtShort.timeZone = [NSTimeZone localTimeZone];
        outFmt = [NSDateFormatter new];
        outFmt.dateFormat = @"yyyy-MM-dd HH:mm";
        outFmt.timeZone = [NSTimeZone localTimeZone];
        tsLock = [NSLock new];
    });

    [tsLock lock];
    NSDate *dt = [isoFrac dateFromString:str];
    if (!dt) dt = [isoPlain dateFromString:str];
    if (!dt) {
        NSString *norm = [str stringByReplacingOccurrencesOfString:@"T" withString:@" "];
        if (norm.length >= 19) dt = [localFmtFull dateFromString:[norm substringToIndex:19]];
        if (!dt && norm.length >= 16) dt = [localFmtShort dateFromString:[norm substringToIndex:16]];
    }
    NSString *formatted = dt ? [outFmt stringFromDate:dt] :
        ([str stringByReplacingOccurrencesOfString:@"T" withString:@" "].length > 16
         ? [[str stringByReplacingOccurrencesOfString:@"T" withString:@" "] substringToIndex:16]
         : [str stringByReplacingOccurrencesOfString:@"T" withString:@" "]);
    NSInteger ts = dt ? (NSInteger)[dt timeIntervalSince1970] : 0;
    [tsLock unlock];

    if (localOut) *localOut = formatted ?: @"";
    return ts;
}

static NSInteger TierOf(NSString *title) {
    static NSRegularExpression *regex;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        regex = [NSRegularExpression regularExpressionWithPattern:
                     @"(?<![\\d.])(\\d{1,2})\\s*[xX](?=team|Team|TEAM|plus|Plus|pro|Pro|[\\s｜|/，,、~\\p{Han}]|$)"
                                                          options:0
                                                            error:nil];
    });
    __block NSInteger best = 0;
    [regex enumerateMatchesInString:title ?: @""
                            options:0
                              range:NSMakeRange(0, title.length)
                         usingBlock:^(NSTextCheckingResult *result, NSMatchingFlags flags, BOOL *stop) {
        (void)flags; (void)stop;
        NSInteger value = [[title substringWithRange:[result rangeAtIndex:1]] integerValue];
        if (value == 1 || value == 2 || value == 3 || value == 5 || value == 10 || value == 20) {
            if (value > best) best = value;
        }
    }];
    return best;
}

static NSDictionary *FirstJSONBlock(NSString *html, NSString *requiredKey) {
    static NSRegularExpression *regex;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        regex = [NSRegularExpression regularExpressionWithPattern:
                     @"<script[^>]*type=\"application/json\"[^>]*>([\\s\\S]*?)</script>"
                                                          options:0
                                                            error:nil];
    });
    if (!html.length) return nil;
    __block NSDictionary *found = nil;
    [regex enumerateMatchesInString:html
                            options:0
                              range:NSMakeRange(0, html.length)
                         usingBlock:^(NSTextCheckingResult *result, NSMatchingFlags flags, BOOL *stop) {
        (void)flags;
        NSString *body = [html substringWithRange:[result rangeAtIndex:1]];
        NSData *data = [body dataUsingEncoding:NSUTF8StringEncoding];
        id parsed = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
        if ([parsed isKindOfClass:[NSDictionary class]] && parsed[requiredKey]) {
            found = parsed;
            *stop = YES;
        }
    }];
    return found;
}

static NSString *JSLiteral(NSString *text) {
    NSMutableString *out = [NSMutableString stringWithString:@"\""];
    for (NSUInteger i = 0; i < text.length; i++) {
        unichar c = [text characterAtIndex:i];
        if (c == '"' || c == '\\') {
            [out appendFormat:@"\\%C", c];
        } else if (c == '\n') {
            [out appendString:@"\\n"];
        } else if (c == '\r') {
            [out appendString:@"\\r"];
        } else if (c == 0x2028 || c == 0x2029) {
            [out appendFormat:@"\\u%04x", c];
        } else {
            [out appendFormat:@"%C", c];
        }
    }
    [out appendString:@"\""];
    return out;
}

static NSNumber *NumberOrNil(id value) {
    if ([value isKindOfClass:[NSNumber class]]) return value;
    if ([value isKindOfClass:[NSString class]]) {
        NSScanner *scanner = [NSScanner scannerWithString:value];
        double parsed = 0;
        if ([scanner scanDouble:&parsed]) return @(parsed);
    }
    return nil;
}

static BOOL BoolOrNo(id value) {
    if ([value isKindOfClass:[NSNumber class]]) return [value boolValue];
    if ([value isKindOfClass:[NSString class]]) {
        NSString *low = [(NSString *)value lowercaseString];
        return [low isEqualToString:@"true"] || [low isEqualToString:@"1"] || [low isEqualToString:@"yes"];
    }
    return NO;
}

static NSInteger IntOrZero(id value) {
    NSNumber *n = NumberOrNil(value);
    return n ? n.integerValue : 0;
}

#pragma mark - 持久化单条实价缓存与五重防封护盾状态

static NSMutableDictionary *gVerifyCache = nil;      // url.lowercaseString -> NSDictionary
static NSMutableDictionary *gShopHits = nil;         // host -> NSMutableArray<NSNumber(ts)>
static NSMutableDictionary *gShopWafUntil = nil;     // host -> NSNumber(ts)
static NSTimeInterval gLastGlobalVerifyTs = 0;
static NSLock *gShieldLock = nil;

static void InitShieldStorage(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        gShieldLock = [NSLock new];
        id vc = ReadJSONFile(@"verify_cache.json");
        gVerifyCache = [vc isKindOfClass:[NSMutableDictionary class]] ? vc : [NSMutableDictionary dictionary];
        id ss = ReadJSONFile(@"shield_state.json");
        gShopHits = [NSMutableDictionary dictionary];
        gShopWafUntil = [NSMutableDictionary dictionary];
        if ([ss isKindOfClass:[NSDictionary class]]) {
            if ([ss[@"hits"] isKindOfClass:[NSDictionary class]]) {
                for (NSString *h in ss[@"hits"]) {
                    NSArray *arr = ss[@"hits"][h];
                    if ([arr isKindOfClass:[NSArray class]]) gShopHits[h] = [arr mutableCopy];
                }
            }
            if ([ss[@"waf"] isKindOfClass:[NSDictionary class]]) {
                [gShopWafUntil addEntriesFromDictionary:ss[@"waf"]];
            }
        }
    });
}

static void PersistVerifyCacheLocked(void) {
    NSTimeInterval now = [[NSDate date] timeIntervalSince1970];
    NSMutableArray *expired = [NSMutableArray array];
    for (NSString *k in gVerifyCache) {
        NSTimeInterval ts = [gVerifyCache[k][@"verified_ts"] doubleValue];
        if (now - ts > gVerifyCacheTTL) [expired addObject:k];
    }
    for (NSString *k in expired) [gVerifyCache removeObjectForKey:k];
    WriteJSONFile(@"verify_cache.json", gVerifyCache);
}

static void PersistShieldStateLocked(void) {
    NSTimeInterval now = [[NSDate date] timeIntervalSince1970];
    NSMutableDictionary *cleanHits = [NSMutableDictionary dictionary];
    for (NSString *h in gShopHits.allKeys) {
        NSMutableArray *kept = [NSMutableArray array];
        for (NSNumber *t in gShopHits[h]) {
            if (now - t.doubleValue < 3600.0) [kept addObject:t];
        }
        if (kept.count) {
            gShopHits[h] = kept;
            cleanHits[h] = kept;
        } else {
            [gShopHits removeObjectForKey:h];
        }
    }
    NSMutableDictionary *cleanWaf = [NSMutableDictionary dictionary];
    for (NSString *h in gShopWafUntil.allKeys) {
        if ([gShopWafUntil[h] doubleValue] > now) {
            cleanWaf[h] = gShopWafUntil[h];
        } else {
            [gShopWafUntil removeObjectForKey:h];
        }
    }
    WriteJSONFile(@"shield_state.json", @{@"hits": cleanHits, @"waf": cleanWaf});
}

static NSDictionary *CachedVerifyForURL(NSString *urlString) {
    InitShieldStorage();
    NSString *key = [NormalizeOfferURL(urlString) lowercaseString];
    if (!key.length) return nil;
    [gShieldLock lock];
    NSDictionary *entry = gVerifyCache[key];
    NSTimeInterval now = [[NSDate date] timeIntervalSince1970];
    if (entry && (now - [entry[@"verified_ts"] doubleValue]) > gVerifyCacheTTL) {
        [gVerifyCache removeObjectForKey:key];
        entry = nil;
    }
    [gShieldLock unlock];
    return entry;
}

static NSDictionary *ShieldStatusSnapshot(void) {
    InitShieldStorage();
    NSTimeInterval now = [[NSDate date] timeIntervalSince1970];
    NSMutableDictionary *shopHosts = [NSMutableDictionary dictionary];
    NSMutableDictionary *wafBlocked = [NSMutableDictionary dictionary];
    NSInteger cacheCount = 0;

    [gShieldLock lock];
    for (NSString *k in gVerifyCache) {
        if (now - [gVerifyCache[k][@"verified_ts"] doubleValue] <= gVerifyCacheTTL) cacheCount++;
    }
    for (NSString *h in gShopHits.allKeys) {
        NSInteger in10m = 0, in1h = 0;
        NSTimeInterval lastTs = 0;
        for (NSNumber *t in gShopHits[h]) {
            double age = now - t.doubleValue;
            if (age < 600.0) in10m++;
            if (age < 3600.0) in1h++;
            if (t.doubleValue > lastTs) lastTs = t.doubleValue;
        }
        if (in1h > 0) {
            NSInteger gapWait = (NSInteger)ceil(MAX(0.0, gVerifyMinGapSameHost - (now - lastTs)));
            shopHosts[h] = @{
                @"used_10m": @(in10m),
                @"limit_10m": @(gVerifyMaxPerHost10Min),
                @"used_1h": @(in1h),
                @"limit_1h": @(kVerifyMaxPerHostHour),
                @"gap_wait": @(gapWait),
            };
        }
    }
    for (NSString *h in gShopWafUntil.allKeys) {
        double until = [gShopWafUntil[h] doubleValue];
        if (until > now) {
            wafBlocked[h] = @((NSInteger)ceil(until - now));
        }
    }
    [gShieldLock unlock];

    return @{
        @"agg_cooldown": AggCooldownSnapshot(),
        @"shop_hosts": shopHosts,
        @"shop_waf": wafBlocked,
        @"verify_cache_count": @(cacheCount),
        @"rules": @{
            @"same_host_gap_sec": @((NSInteger)gVerifyMinGapSameHost),
            @"global_gap_sec": @((NSInteger)kVerifyMinGapGlobal),
            @"max_per_10m": @(gVerifyMaxPerHost10Min),
            @"max_per_1h": @(kVerifyMaxPerHostHour),
            @"cache_ttl_min": @((NSInteger)(gVerifyCacheTTL / 60)),
            @"waf_cooldown_min": @((NSInteger)(kVerifyWafCooldown / 60)),
        },
    };
}

static void ClearVerifyPriceCacheOnly(void) {
    InitShieldStorage();
    [gShieldLock lock];
    [gVerifyCache removeAllObjects];
    WriteJSONFile(@"verify_cache.json", gVerifyCache);
    [gShieldLock unlock];
}

#pragma mark - 商品记录构造

static BOOL IsValidProductURL(NSString *link) {
    NSURL *u = [NSURL URLWithString:link];
    if (!u) return NO;
    NSString *scheme = u.scheme.lowercaseString;
    if (![scheme isEqualToString:@"http"] && ![scheme isEqualToString:@"https"]) return NO;
    NSString *host = u.host.lowercaseString;
    if (!host.length || ![host containsString:@"."]) return NO;
    // 拒绝裸域名首页或无具体商品标识的引流占位链接
    NSString *path = u.path ?: @"";
    BOOL hasDetailPath = (path.length > 1 && ![path isEqualToString:@"/"]);
    BOOL hasQuery = (u.query.length > 0);
    return hasDetailPath || hasQuery;
}

static BOOL IsSuspectBaitTitle(NSString *title) {
    static NSRegularExpression *re;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        re = [NSRegularExpression regularExpressionWithPattern:
              @"补差价|专拍|拍前联系|改价|运费链接|测试链接|测试商品|优惠码|折扣码|8折优惠|7折优惠|仅咨询|联系客服下单|1元链接|定金|押金"
                                                     options:NSRegularExpressionCaseInsensitive
                                                       error:nil];
    });
    if (!title.length) return NO;
    return [re firstMatchInString:title options:0 range:NSMakeRange(0, title.length)] != nil;
}

static NSDictionary *MakeOffer(NSString *source, id title, id price, id stock, id shop,
                               id urlString, id updated, id category, BOOL inStock,
                               NSDictionary *extra) {
    if (![title isKindOfClass:[NSString class]] || ![urlString isKindOfClass:[NSString class]]) return nil;
    NSString *cleanTitle = Tidy(title);
    NSNumber *priceNumber = NumberOrNil(price);
    NSString *link = NormalizeOfferURL(urlString);
    if (!cleanTitle.length || !priceNumber || !link.length) return nil;
    double pv = priceNumber.doubleValue;
    if (pv <= 0.0 || pv > 50000.0 || !IsValidProductURL(link)) return nil;

    NSString *updatedLocal = @"";
    NSInteger updatedTs = ParseTimestamp(updated, &updatedLocal);

    id stockValue = stock;
    if ([stockValue isKindOfClass:[NSString class]]) stockValue = NumberOrNil(stockValue);
    if (![stockValue isKindOfClass:[NSNumber class]]) stockValue = [NSNull null];

    BOOL isBusiness =
        ([cleanTitle rangeOfString:@"business" options:NSCaseInsensitiveSearch].location != NSNotFound)
        && ![cleanTitle.lowercaseString containsString:@"notion"];
    BOOL isSuspect = IsSuspectBaitTitle(cleanTitle);

    NSURL *parsedURL = [NSURL URLWithString:link];
    NSString *shopHost = parsedURL.host.lowercaseString ?: @"";

    NSMutableDictionary *rec = [@{
        @"source": source,
        @"title": cleanTitle,
        @"price": priceNumber,
        @"stock": stockValue,
        @"shop": Tidy([shop isKindOfClass:[NSString class]] ? shop : @""),
        @"shop_host": shopHost,
        @"url": link,
        @"updated": updatedLocal,
        @"updated_ts": @(updatedTs),
        @"category": [category isKindOfClass:[NSString class]] ? category : @"",
        @"in_stock": @(inStock),
        @"tier": @(TierOf(cleanTitle)),
        @"business": @(isBusiness),
        @"suspect": @(isSuspect),
    } mutableCopy];

    if (extra) {
        [rec addEntriesFromDictionary:extra];
    }
    return rec;
}

#pragma mark - 四个数据源（只访问公开聚合站）

typedef void (^FetchDoneBlock)(BOOL throttled, NSInteger cooldownLeft, NSString *errorMsg);

static void FetchCardnav(NSString *query, NSInteger page, NSInteger maxPages,
                         NSMutableArray *out, FetchDoneBlock finished) {
    if (page > maxPages) { finished(NO, 0, nil); return; }
    NSString *url = [NSString stringWithFormat:
        @"https://cardnav.xyz/market?q=%@&page=%ld&pageSize=100", PercentEncode(query), (long)page];
    HTTPGet(url, 30, ^(NSData *data, NSError *error) {
        if (error || !data) {
            BOOL throttled = error && [error.userInfo[@"throttled"] boolValue];
            NSInteger cd = throttled ? [error.userInfo[@"cooldown"] integerValue] : 0;
            finished(throttled, cd, throttled ? nil : ErrorSummary(error));
            return;
        }
        NSString *html = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
        NSDictionary *root = FirstJSONBlock(html, @"rows");
        if (!root) {
            finished(NO, 0, page == 1 ? @"页面结构变化或需验证" : nil);
            return;
        }
        for (NSDictionary *row in root[@"rows"]) {
            if (![row isKindOfClass:[NSDictionary class]]) continue;
            NSNumber *stock = [row[@"stock"] isKindOfClass:[NSNumber class]] ? row[@"stock"] : nil;
            BOOL inStock = BoolOrNo(row[@"inStock"]) && (stock == nil || stock.integerValue > 0);
            NSDictionary *offer = MakeOffer(@"cardnav", row[@"name"], row[@"priceNumber"], stock,
                                            row[@"siteName"], row[@"productUrl"],
                                            row[@"refreshTime"], row[@"autoCategory"], inStock, nil);
            if (offer) [out addObject:offer];
        }
        NSInteger pageCount = IntOrZero(root[@"pageCount"]);
        if (pageCount <= 0) pageCount = 1;
        if (page >= pageCount || page >= maxPages) { finished(NO, 0, nil); return; }
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(2.0 * NSEC_PER_SEC)),
                       dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
            FetchCardnav(query, page + 1, maxPages, out, finished);
        });
    });
}

static NSDictionary *ParseLdxpOffer(NSDictionary *offer) {
    if (![offer isKindOfClass:[NSDictionary class]]) return nil;
    NSString *status = [offer[@"stockStatus"] isKindOfClass:[NSString class]] ? offer[@"stockStatus"] : @"";
    NSNumber *count = NumberOrNil(offer[@"stockCount"]);
    BOOL known = [@[@"sufficient", @"normal", @"low"] containsObject:status];
    BOOL inStock = known || (count != nil && count.integerValue > 0);

    NSMutableDictionary *extra = [NSMutableDictionary dictionary];
    NSNumber *staleDays = NumberOrNil(offer[@"staleDays"]);
    if (staleDays) extra[@"stale_days"] = staleDays;
    if ([offer[@"telegram"] isKindOfClass:[NSString class]] && [offer[@"telegram"] length]) {
        extra[@"telegram"] = offer[@"telegram"];
    }
    if ([offer[@"shopUrl"] isKindOfClass:[NSString class]] && [offer[@"shopUrl"] length]) {
        extra[@"shop_url"] = offer[@"shopUrl"];
    }
    return MakeOffer(@"ldxp", offer[@"name"], offer[@"price"], count,
                     offer[@"shopName"], offer[@"itemUrl"],
                     offer[@"updatedAt"], offer[@"category"], inStock, extra);
}

static void FetchLdxp(NSString *query, NSInteger page, NSInteger maxPages,
                      NSMutableArray *out, FetchDoneBlock finished) {
    if (page > maxPages) { finished(NO, 0, nil); return; }
    NSString *url = [NSString stringWithFormat:
        @"https://ldxp.qizhang.org/api/products?q=%@&sort=relevance&page=%ld&pageSize=60",
        PercentEncode(query), (long)page];
    HTTPGet(url, 30, ^(NSData *data, NSError *error) {
        if (error || !data) {
            BOOL throttled = error && [error.userInfo[@"throttled"] boolValue];
            NSInteger cd = throttled ? [error.userInfo[@"cooldown"] integerValue] : 0;
            finished(throttled, cd, throttled ? nil : ErrorSummary(error));
            return;
        }
        NSDictionary *root = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        if (![root isKindOfClass:[NSDictionary class]]) {
            finished(NO, 0, page == 1 ? @"返回非 JSON 数据" : nil);
            return;
        }
        for (NSDictionary *item in root[@"items"]) {
            if (![item isKindOfClass:[NSDictionary class]]) continue;
            for (NSDictionary *offer in item[@"offers"]) {
                NSDictionary *made = ParseLdxpOffer(offer);
                if (made) [out addObject:made];
            }
        }
        NSInteger totalPages = IntOrZero(root[@"totalPages"]);
        if (totalPages <= 0) totalPages = 1;
        if (page >= totalPages || page >= maxPages) { finished(NO, 0, nil); return; }
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.5 * NSEC_PER_SEC)),
                       dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
            FetchLdxp(query, page + 1, maxPages, out, finished);
        });
    });
}

static void FetchAiprobe(NSString *query, NSInteger page, NSInteger maxPages,
                         NSMutableArray *out, FetchDoneBlock finished) {
    if (page > maxPages) { finished(NO, 0, nil); return; }
    NSString *url = [NSString stringWithFormat:
        @"https://aiprobe.yumeapi.cn/api/v1/resources/catalog?q=%@&page=%ld",
        PercentEncode(query), (long)page];
    HTTPGet(url, 30, ^(NSData *data, NSError *error) {
        if (error || !data) {
            BOOL throttled = error && [error.userInfo[@"throttled"] boolValue];
            NSInteger cd = throttled ? [error.userInfo[@"cooldown"] integerValue] : 0;
            finished(throttled, cd, throttled ? nil : ErrorSummary(error));
            return;
        }
        NSDictionary *root = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        if (![root isKindOfClass:[NSDictionary class]]) {
            finished(NO, 0, page == 1 ? @"返回非 JSON 数据" : nil);
            return;
        }
        for (NSDictionary *group in root[@"groups"]) {
            if (![group isKindOfClass:[NSDictionary class]]) continue;
            for (NSDictionary *entry in group[@"entries"]) {
                if (![entry isKindOfClass:[NSDictionary class]]) continue;
                NSNumber *stock = [entry[@"stock"] isKindOfClass:[NSNumber class]] ? entry[@"stock"] : nil;
                BOOL inStock = BoolOrNo(entry[@"available"]) && (stock == nil || stock.integerValue > 0);
                NSDictionary *made = MakeOffer(@"aiprobe", entry[@"name"], entry[@"price"], stock,
                                               entry[@"shop"], entry[@"url"],
                                               entry[@"checkedAt"], entry[@"category"], inStock, nil);
                if (made) [out addObject:made];
            }
        }
        NSInteger pageCount = IntOrZero(root[@"pages"]);
        if (pageCount <= 0) pageCount = 1;
        if (page >= pageCount || page >= maxPages) { finished(NO, 0, nil); return; }
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.5 * NSEC_PER_SEC)),
                       dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
            FetchAiprobe(query, page + 1, maxPages, out, finished);
        });
    });
}

static NSDictionary *gBusinessCache = nil;
static NSDictionary *gPriceaiSnapshotCache = nil;
static NSDictionary *gShukaCache = nil;
static NSDictionary *gSuppliersCache = nil;
static NSDictionary *gRelaysCache = nil;
static NSLock *gAuxCacheLock = nil;

static void InitAuxCacheLock(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{ gAuxCacheLock = [NSLock new]; });
}

static void FetchBusiness(BOOL force, NSMutableArray *out, FetchDoneBlock finished) {
    InitAuxCacheLock();
    if (!force) {
        [gAuxCacheLock lock];
        NSDictionary *cached = gBusinessCache;
        [gAuxCacheLock unlock];
        if (cached && [[NSDate date] timeIntervalSinceDate:cached[@"at"]] < kBusinessCacheTTL) {
            NSArray *offers = cached[@"offers"];
            if (offers.count) [out addObjectsFromArray:offers];
            finished(NO, 0, nil);
            return;
        }
    }

    NSString *url = @"https://ldxp.qizhang.org/api/products?q=business&sort=relevance&page=1&pageSize=60";
    HTTPGet(url, 30, ^(NSData *data, NSError *error) {
        if (error || !data) {
            BOOL throttled = error && [error.userInfo[@"throttled"] boolValue];
            NSInteger cd = throttled ? [error.userInfo[@"cooldown"] integerValue] : 0;
            finished(throttled, cd, throttled ? nil : ErrorSummary(error));
            return;
        }
        NSDictionary *root = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        if (![root isKindOfClass:[NSDictionary class]]) {
            finished(NO, 0, @"返回非 JSON 数据");
            return;
        }
        NSMutableArray *fresh = [NSMutableArray array];
        for (NSDictionary *item in root[@"items"]) {
            if (![item isKindOfClass:[NSDictionary class]]) continue;
            for (NSDictionary *offer in item[@"offers"]) {
                if (![offer isKindOfClass:[NSDictionary class]]) continue;
                NSString *name = [offer[@"name"] isKindOfClass:[NSString class]] ? offer[@"name"] : @"";
                if ([name rangeOfString:@"business" options:NSCaseInsensitiveSearch].location == NSNotFound) continue;
                if ([name.lowercaseString containsString:@"notion"]) continue;
                NSDictionary *made = ParseLdxpOffer(offer);
                if (made) [fresh addObject:made];
            }
        }
        if (fresh.count) [out addObjectsFromArray:fresh];
        [gAuxCacheLock lock];
        gBusinessCache = @{@"at": [NSDate date], @"offers": [fresh copy]};
        [gAuxCacheLock unlock];
        finished(NO, 0, nil);
    });
}

static void FilterPriceaiProducts(NSArray *products, NSString *snapshotGenAt,
                                  NSString *query, NSMutableArray *out) {
    NSArray *tokens = [[query lowercaseString] componentsSeparatedByCharactersInSet:
                       [NSCharacterSet whitespaceAndNewlineCharacterSet]];
    NSMutableArray *needles = [NSMutableArray array];
    for (NSString *token in tokens) {
        if (token.length) [needles addObject:token];
    }

    for (NSDictionary *product in products) {
        if (![product isKindOfClass:[NSDictionary class]]) continue;
        NSString *prodHay = [[NSString stringWithFormat:@"%@ %@ %@ %@ %@",
                              product[@"id"] ?: @"", product[@"name"] ?: @"",
                              product[@"spec"] ?: @"", product[@"platform"] ?: @"",
                              product[@"summary"] ?: @""] lowercaseString];

        NSMutableArray *candidates = [NSMutableArray array];
        if ([product[@"top_offers"] isKindOfClass:[NSArray class]]) {
            [candidates addObjectsFromArray:product[@"top_offers"]];
        }
        if ([product[@"lowest_offer"] isKindOfClass:[NSDictionary class]]) {
            [candidates addObject:product[@"lowest_offer"]];
        }

        for (NSDictionary *offer in candidates) {
            if (![offer isKindOfClass:[NSDictionary class]]) continue;
            NSString *title = [offer[@"title"] isKindOfClass:[NSString class]] ? offer[@"title"] : @"";
            NSString *fullHay = [NSString stringWithFormat:@"%@ %@", prodHay, title.lowercaseString];
            BOOL all = needles.count > 0;
            for (NSString *needle in needles) {
                if (![fullHay containsString:needle]) { all = NO; break; }
            }
            if (!all) continue;

            NSString *store = [offer[@"source_store_name"] isKindOfClass:[NSString class]]
                                  ? offer[@"source_store_name"] : offer[@"source_name"];
            NSString *status = [offer[@"status"] isKindOfClass:[NSString class]] ? offer[@"status"] : @"";
            NSString *effStatus = [offer[@"effective_status"] isKindOfClass:[NSString class]]
                                      ? offer[@"effective_status"] : @"";
            BOOL inStock = [status isEqualToString:@"in_stock"] || [effStatus isEqualToString:@"available"];

            id tsCandidate = offer[@"verified_at"];
            if (![tsCandidate isKindOfClass:[NSString class]] || ![tsCandidate length]) tsCandidate = offer[@"last_seen_at"];
            if (![tsCandidate isKindOfClass:[NSString class]] || ![tsCandidate length]) tsCandidate = offer[@"captured_at"];
            if (![tsCandidate isKindOfClass:[NSString class]] || ![tsCandidate length]) tsCandidate = product[@"latest_seen_at"];
            if (![tsCandidate isKindOfClass:[NSString class]] || ![tsCandidate length]) tsCandidate = snapshotGenAt;

            NSMutableDictionary *extra = [NSMutableDictionary dictionary];
            if ([offer[@"freshness_status"] isKindOfClass:[NSString class]] && [offer[@"freshness_status"] length]) {
                extra[@"freshness"] = offer[@"freshness_status"];
            }
            NSNumber *minQty = NumberOrNil(offer[@"min_order_quantity"]);
            if (minQty && minQty.integerValue > 1) extra[@"min_qty"] = minQty;

            NSDictionary *made = MakeOffer(@"priceai", title, offer[@"price"],
                                           offer[@"stock_count"], store, offer[@"url"],
                                           tsCandidate, product[@"name"], inStock, extra);
            if (made) [out addObject:made];
        }
    }
}

static void FetchPriceai(NSString *query, BOOL force, NSMutableArray *out, FetchDoneBlock finished) {
    InitAuxCacheLock();
    if (!force) {
        [gAuxCacheLock lock];
        NSDictionary *cached = gPriceaiSnapshotCache;
        [gAuxCacheLock unlock];
        if (cached && [[NSDate date] timeIntervalSinceDate:cached[@"at"]] < kPriceaiSnapshotTTL) {
            FilterPriceaiProducts(cached[@"products"], cached[@"generated_at"], query, out);
            finished(NO, 0, nil);
            return;
        }
    }

    HTTPGet(@"https://data.priceai.cc/latest.json", 20, ^(NSData *pointerData, NSError *pointerError) {
        if (pointerError || !pointerData) {
            BOOL throttled = pointerError && [pointerError.userInfo[@"throttled"] boolValue];
            NSInteger cd = throttled ? [pointerError.userInfo[@"cooldown"] integerValue] : 0;
            finished(throttled, cd, throttled ? nil : ErrorSummary(pointerError));
            return;
        }
        NSDictionary *pointer = [NSJSONSerialization JSONObjectWithData:pointerData options:0 error:nil];
        NSString *snapshotURL = [pointer isKindOfClass:[NSDictionary class]] ? pointer[@"snapshot_url"] : nil;
        NSString *genAt = [pointer isKindOfClass:[NSDictionary class]] && [pointer[@"generated_at"] isKindOfClass:[NSString class]]
                              ? pointer[@"generated_at"] : @"";
        if (![snapshotURL isKindOfClass:[NSString class]] || !snapshotURL.length) {
            finished(NO, 0, @"快照索引缺失");
            return;
        }
        HTTPGet(snapshotURL, 45, ^(NSData *snapshotData, NSError *snapshotError) {
            if (snapshotError || !snapshotData) {
                BOOL throttled = snapshotError && [snapshotError.userInfo[@"throttled"] boolValue];
                NSInteger cd = throttled ? [snapshotError.userInfo[@"cooldown"] integerValue] : 0;
                finished(throttled, cd, throttled ? nil : ErrorSummary(snapshotError));
                return;
            }
            NSDictionary *snapshot = [NSJSONSerialization JSONObjectWithData:snapshotData options:0 error:nil];
            NSArray *products = ([snapshot isKindOfClass:[NSDictionary class]] &&
                                 [snapshot[@"products"] isKindOfClass:[NSArray class]])
                                ? snapshot[@"products"] : nil;
            if (!products) {
                finished(NO, 0, @"快照 JSON 格式异常");
                return;
            }
            [gAuxCacheLock lock];
            gPriceaiSnapshotCache = @{@"at": [NSDate date], @"products": products, @"generated_at": genAt};
            [gAuxCacheLock unlock];

            FilterPriceaiProducts(products, genAt, query, out);
            finished(NO, 0, nil);
        });
    });
}

/// Lowb.cc 公开只读接口（限频 ≤2 页、仅收在售 active 且标题/分类命中关键词的真实商品）
static void FetchLowb(NSString *query, NSInteger page, NSInteger maxPages,
                      NSMutableArray *out, FetchDoneBlock finished) {
    NSInteger capped = MIN(maxPages, 2);
    if (page > capped) { finished(NO, 0, nil); return; }
    NSString *url = [NSString stringWithFormat:
        @"https://lowb.cc/api/v1/public/products?q=%@&page=%ld&page_size=60",
        PercentEncode(query), (long)page];
    HTTPGet(url, 30, ^(NSData *data, NSError *error) {
        if (error || !data) {
            BOOL throttled = error && [error.userInfo[@"throttled"] boolValue];
            NSInteger cd = throttled ? [error.userInfo[@"cooldown"] integerValue] : 0;
            finished(throttled, cd, throttled ? nil : ErrorSummary(error));
            return;
        }
        NSDictionary *root = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        if (![root isKindOfClass:[NSDictionary class]]) {
            finished(NO, 0, page == 1 ? @"返回非 JSON 数据" : nil);
            return;
        }
        NSArray *tokens = [[query lowercaseString] componentsSeparatedByCharactersInSet:
                           [NSCharacterSet whitespaceAndNewlineCharacterSet]];
        NSMutableArray *needles = [NSMutableArray array];
        for (NSString *t in tokens) { if (t.length) [needles addObject:t]; }

        for (NSDictionary *it in root[@"items"]) {
            if (![it isKindOfClass:[NSDictionary class]]) continue;
            NSString *avail = [it[@"availability"] isKindOfClass:[NSString class]] ? it[@"availability"] : @"active";
            if (![avail isEqualToString:@"active"]) continue;
            NSString *name = [it[@"name"] isKindOfClass:[NSString class]] ? it[@"name"] : @"";
            NSString *catName = [it[@"category_name"] isKindOfClass:[NSString class]] ? it[@"category_name"] : @"";
            // 避免因长描述里偶提关键词拉入完全不相关商品：要求标题或分类至少命中一个核心词
            NSString *hay = [[NSString stringWithFormat:@"%@ %@", name, catName] lowercaseString];
            BOOL relevant = (needles.count == 0);
            for (NSString *n in needles) {
                if ([hay containsString:n]) { relevant = YES; break; }
            }
            if (!relevant) continue;

            NSNumber *stockCount = NumberOrNil(it[@"stock_count"]);
            NSString *stockStatus = [it[@"stock_status"] isKindOfClass:[NSString class]] ? it[@"stock_status"] : @"";
            BOOL inStock = [stockStatus isEqualToString:@"available"] || (stockCount != nil && stockCount.integerValue > 0);
            NSMutableDictionary *extra = [NSMutableDictionary dictionary];
            if ([it[@"delivery_type"] isKindOfClass:[NSString class]] && [it[@"delivery_type"] length]) {
                extra[@"delivery"] = it[@"delivery_type"];
            }
            NSDictionary *made = MakeOffer(@"lowb", name, it[@"price"], stockCount,
                                           it[@"shop_name"], it[@"product_url"],
                                           it[@"last_synced_at"], catName, inStock, extra);
            if (made) [out addObject:made];
        }

        NSInteger totalPages = IntOrZero(root[@"total_pages"]);
        if (totalPages <= 0) totalPages = 1;
        if (page >= totalPages || page >= capped) { finished(NO, 0, nil); return; }
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(2.0 * NSEC_PER_SEC)),
                       dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
            FetchLowb(query, page + 1, maxPages, out, finished);
        });
    });
}

static void FilterShukaItems(NSArray *items, NSString *query, NSMutableArray *out) {
    NSArray *tokens = [[query lowercaseString] componentsSeparatedByCharactersInSet:
                       [NSCharacterSet whitespaceAndNewlineCharacterSet]];
    NSMutableArray *needles = [NSMutableArray array];
    for (NSString *t in tokens) { if (t.length) [needles addObject:t]; }

    for (NSDictionary *it in items) {
        if (![it isKindOfClass:[NSDictionary class]]) continue;
        NSString *title = [it[@"title"] isKindOfClass:[NSString class]] ? it[@"title"] : @"";
        NSString *variant = [it[@"variant"] isKindOfClass:[NSString class]] ? it[@"variant"] : @"";
        NSString *delivery = [it[@"delivery"] isKindOfClass:[NSString class]] ? it[@"delivery"] : @"";
        NSString *hay = [[NSString stringWithFormat:@"%@ %@ %@", title, variant, delivery] lowercaseString];
        BOOL all = needles.count > 0;
        for (NSString *n in needles) {
            if (![hay containsString:n]) { all = NO; break; }
        }
        if (!all) continue;

        NSNumber *stock = NumberOrNil(it[@"stock"]);
        BOOL inStock = (stock == nil || stock.integerValue > 0);
        NSMutableDictionary *extra = [NSMutableDictionary dictionary];
        if ([it[@"warranty"] isKindOfClass:[NSString class]] && [it[@"warranty"] length]) {
            extra[@"warranty"] = it[@"warranty"];
        }
        if (delivery.length) extra[@"delivery"] = delivery;
        NSDictionary *made = MakeOffer(@"shuka", title, it[@"price"], stock,
                                       it[@"shop"], it[@"url"],
                                       it[@"refreshed"], variant, inStock, extra);
        if (made) [out addObject:made];
    }
}

/// 数卡星球公开现货 JSON（本地复用 5 分钟）
static void FetchShuka(NSString *query, BOOL force, NSMutableArray *out, FetchDoneBlock finished) {
    InitAuxCacheLock();
    if (!force) {
        [gAuxCacheLock lock];
        NSDictionary *cached = gShukaCache;
        [gAuxCacheLock unlock];
        if (cached && [[NSDate date] timeIntervalSinceDate:cached[@"at"]] < kPriceaiSnapshotTTL) {
            FilterShukaItems(cached[@"items"], query, out);
            finished(NO, 0, nil);
            return;
        }
    }
    HTTPGet(@"https://shukaplanet.com/api/prices.json", 25, ^(NSData *data, NSError *error) {
        if (error || !data) {
            BOOL throttled = error && [error.userInfo[@"throttled"] boolValue];
            NSInteger cd = throttled ? [error.userInfo[@"cooldown"] integerValue] : 0;
            finished(throttled, cd, throttled ? nil : ErrorSummary(error));
            return;
        }
        NSDictionary *root = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        NSArray *items = ([root isKindOfClass:[NSDictionary class]] && [root[@"items"] isKindOfClass:[NSArray class]])
                             ? root[@"items"] : nil;
        if (!items) {
            finished(NO, 0, @"数卡星球 JSON 格式异常");
            return;
        }
        [gAuxCacheLock lock];
        gShukaCache = @{@"at": [NSDate date], @"items": items};
        [gAuxCacheLock unlock];
        FilterShukaItems(items, query, out);
        finished(NO, 0, nil);
    });
}

#pragma mark - 公开 TG 渠道目录、真实性预览与在线中转站监控

static void FetchSuppliersDirectory(BOOL force, void (^done)(NSDictionary *payload)) {
    InitAuxCacheLock();
    if (!force) {
        [gAuxCacheLock lock];
        NSDictionary *cached = gSuppliersCache;
        [gAuxCacheLock unlock];
        if (cached && [[NSDate date] timeIntervalSinceDate:cached[@"at"]] < 300.0) {
            done(cached[@"payload"]);
            return;
        }
    }
    HTTPGet(@"https://lowb.cc/api/v1/public/suppliers?page=1&page_size=100", 25, ^(NSData *data, NSError *error) {
        if (error || !data) {
            done(@{@"ok": @NO, @"type": @"tg", @"items": @[], @"error": ErrorSummary(error)});
            return;
        }
        @try {
            NSDictionary *root = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
            NSArray *rawItems = ([root isKindOfClass:[NSDictionary class]] && [root[@"items"] isKindOfClass:[NSArray class]])
                                    ? root[@"items"] : @[];
            NSMutableArray *clean = [NSMutableArray array];
            for (NSDictionary *it in rawItems) {
                if (![it isKindOfClass:[NSDictionary class]]) continue;
                NSString *u = [it[@"url"] isKindOfClass:[NSString class]] ? it[@"url"] : @"";
                if (![u hasPrefix:@"http://"] && ![u hasPrefix:@"https://"]) continue;
                NSString *lastLocal = @"";
                NSInteger lastTs = ParseTimestamp(it[@"last_seen_at"], &lastLocal);
                NSString *itemId = [it[@"id"] isKindOfClass:[NSString class]] ? it[@"id"] : u;
                [clean addObject:@{
                    @"id": itemId,
                    @"name": Tidy([it[@"name"] isKindOfClass:[NSString class]] ? it[@"name"] : @""),
                    @"url": u,
                    @"hostname": [it[@"hostname"] isKindOfClass:[NSString class]] ? it[@"hostname"] : @"",
                    @"platform": [it[@"platform"] isKindOfClass:[NSString class]] ? it[@"platform"] : @"website",
                    @"tags": [it[@"tags"] isKindOfClass:[NSArray class]] ? it[@"tags"] : @[],
                    @"mentions_30d": NumberOrNil(it[@"mention_count_30d"]) ?: @0,
                    @"last_seen": lastLocal,
                    @"last_seen_ts": @(lastTs),
                }];
            }
            NSDictionary *payload = @{
                @"ok": @YES,
                @"type": @"tg",
                @"total": NumberOrNil(root[@"total"]) ?: @(clean.count),
                @"items": clean,
            };
            [gAuxCacheLock lock];
            gSuppliersCache = @{@"at": [NSDate date], @"payload": payload};
            [gAuxCacheLock unlock];
            done(payload);
        } @catch (NSException *e) {
            done(@{@"ok": @NO, @"type": @"tg", @"items": @[], @"error": e.reason ?: @"解析供货渠道失败"});
        }
    });
}

static void FetchRelaysDirectory(BOOL force, void (^done)(NSDictionary *payload)) {
    InitAuxCacheLock();
    if (!force) {
        [gAuxCacheLock lock];
        NSDictionary *cached = gRelaysCache;
        [gAuxCacheLock unlock];
        if (cached && [[NSDate date] timeIntervalSinceDate:cached[@"at"]] < 300.0) {
            done(cached[@"payload"]);
            return;
        }
    }
    HTTPGet(@"https://lowb.cc/api/v1/public/relays?online_only=true&page=1&page_size=100", 25, ^(NSData *data, NSError *error) {
        if (error || !data) {
            done(@{@"ok": @NO, @"type": @"relays", @"items": @[], @"error": ErrorSummary(error)});
            return;
        }
        @try {
            NSDictionary *root = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
            NSArray *rawItems = ([root isKindOfClass:[NSDictionary class]] && [root[@"items"] isKindOfClass:[NSArray class]])
                                    ? root[@"items"] : @[];
            NSMutableArray *clean = [NSMutableArray array];
            for (NSDictionary *it in rawItems) {
                if (![it isKindOfClass:[NSDictionary class]]) continue;
                NSString *u = [it[@"url"] isKindOfClass:[NSString class]] ? it[@"url"] : @"";
                if (![u hasPrefix:@"http://"] && ![u hasPrefix:@"https://"]) continue;
                if (!BoolOrNo(it[@"online"])) continue;
                NSString *itemId = [it[@"id"] isKindOfClass:[NSString class]] ? it[@"id"] : u;
                [clean addObject:@{
                    @"id": itemId,
                    @"name": Tidy([it[@"name"] isKindOfClass:[NSString class]] ? it[@"name"] : @""),
                    @"url": u,
                    @"hostname": [it[@"hostname"] isKindOfClass:[NSString class]] ? it[@"hostname"] : @"",
                    @"system": [it[@"system_label"] isKindOfClass:[NSString class]] ? it[@"system_label"] : @"",
                    @"latency_ms": NumberOrNil(it[@"latency_ms"]) ?: @0,
                    @"uptime_30d": NumberOrNil(it[@"uptime_30d_pct"]) ?: @0,
                    @"register_enabled": @(BoolOrNo(it[@"register_enabled"])),
                    @"tags": [it[@"tags"] isKindOfClass:[NSArray class]] ? it[@"tags"] : @[],
                }];
            }
            NSDictionary *payload = @{
                @"ok": @YES,
                @"type": @"relays",
                @"total": NumberOrNil(root[@"total"]) ?: @(clean.count),
                @"items": clean,
            };
            [gAuxCacheLock lock];
            gRelaysCache = @{@"at": [NSDate date], @"payload": payload};
            [gAuxCacheLock unlock];
            done(payload);
        } @catch (NSException *e) {
            done(@{@"ok": @NO, @"type": @"relays", @"items": @[], @"error": e.reason ?: @"解析中转站列表失败"});
        }
    });
}

/// 真实性校验公开 Telegram 频道（访问官方只读网页预览 https://t.me/s/<handle>）
static void VerifyPublicTelegramChannel(NSString *rawURL, void (^done)(NSDictionary *result)) {
    NSURL *u = [NSURL URLWithString:rawURL ?: @""];
    NSString *host = u.host.lowercaseString;
    if (!u || !([host isEqualToString:@"t.me"] || [host isEqualToString:@"telegram.me"])) {
        done(@{@"ok": @NO, @"url": rawURL ?: @"", @"error": @"仅支持 t.me 公开频道核验"});
        return;
    }
    NSString *handle = [u.path stringByTrimmingCharactersInSet:[NSCharacterSet characterSetWithCharactersInString:@"/"]];
    if ([handle hasPrefix:@"s/"]) handle = [handle substringFromIndex:2];
    if (!handle.length || [handle hasPrefix:@"+"] || [handle containsString:@"/"]) {
        done(@{@"ok": @NO, @"url": rawURL ?: @"", @"error": @"私有邀请链接或机器人暂不支持网页预览，请点外链确认"});
        return;
    }
    NSString *previewURL = [NSString stringWithFormat:@"https://t.me/s/%@", handle];
    HTTPGet(previewURL, 15, ^(NSData *data, NSError *error) {
        if (error || !data) {
            done(@{@"ok": @NO, @"url": rawURL, @"error": ErrorSummary(error)});
            return;
        }
        NSString *html = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"";
        NSRegularExpression *reTitle = [NSRegularExpression regularExpressionWithPattern:@"tgme_channel_info_header_title[^>]*><span[^>]*>(.*?)</span>" options:NSRegularExpressionDotMatchesLineSeparators error:nil];
        NSRegularExpression *reSubs = [NSRegularExpression regularExpressionWithPattern:@"tgme_channel_info_counter[^>]*><span[^>]*>(.*?)</span>" options:NSRegularExpressionDotMatchesLineSeparators error:nil];
        NSRegularExpression *reMsgs = [NSRegularExpression regularExpressionWithPattern:@"tgme_widget_message_text[^>]*>(.*?)</div>" options:NSRegularExpressionDotMatchesLineSeparators error:nil];
        NSRegularExpression *reTags = [NSRegularExpression regularExpressionWithPattern:@"<[^>]+>" options:0 error:nil];

        NSTextCheckingResult *tm = [reTitle firstMatchInString:html options:0 range:NSMakeRange(0, html.length)];
        NSString *title = tm ? Tidy([reTags stringByReplacingMatchesInString:[html substringWithRange:[tm rangeAtIndex:1]] options:0 range:NSMakeRange(0, [tm rangeAtIndex:1].length) withTemplate:@" "]) : @"";
        NSTextCheckingResult *sm = [reSubs firstMatchInString:html options:0 range:NSMakeRange(0, html.length)];
        NSString *subs = sm ? Tidy([html substringWithRange:[sm rangeAtIndex:1]]) : @"";

        NSArray<NSTextCheckingResult *> *ms = [reMsgs matchesInString:html options:0 range:NSMakeRange(0, html.length)];
        NSMutableArray *snippets = [NSMutableArray array];
        NSInteger start = MAX(0, (NSInteger)ms.count - 2);
        for (NSInteger i = (NSInteger)ms.count - 1; i >= start; i--) {
            NSString *rawMsg = [html substringWithRange:[ms[i] rangeAtIndex:1]];
            NSString *plain = Tidy([reTags stringByReplacingMatchesInString:rawMsg options:0 range:NSMakeRange(0, rawMsg.length) withTemplate:@" "]);
            if (plain.length > 180) plain = [[plain substringToIndex:180] stringByAppendingString:@"…"];
            if (plain.length) [snippets addObject:plain];
        }

        BOOL alive = (title.length > 0 || snippets.count > 0);
        done(@{
            @"ok": @(alive),
            @"url": rawURL,
            @"alive": @(alive),
            @"title": title,
            @"subscribers": subs,
            @"recent_messages": snippets,
            @"error": alive ? @"" : @"该频道未开启公开预览或已失效/私密",
        });
    });
}

#pragma mark - 精准价格合并与聚合

typedef void (^HubSearchBlock)(NSArray *items, NSDictionary *status, BOOL fromCache, NSString *fetchedAt);

static NSMutableDictionary *HubCache(void) {
    static NSMutableDictionary *cache;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ cache = [NSMutableDictionary dictionary]; });
    return cache;
}

static NSLock *HubCacheLock(void) {
    static NSLock *lock;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ lock = [NSLock new]; });
    return lock;
}

/// 将 30 分钟内已核实的真实价格叠加到聚合条目上
static NSArray *OverlayVerifiedPrices(NSArray *items) {
    NSMutableArray *result = [NSMutableArray arrayWithCapacity:items.count];
    for (NSDictionary *item in items) {
        NSDictionary *v = CachedVerifyForURL(item[@"url"]);
        if (!v) {
            [result addObject:item];
            continue;
        }
        NSMutableDictionary *m = [item mutableCopy];
        m[@"verified"] = @YES;
        if (v[@"real_price"]) m[@"real_price"] = v[@"real_price"];
        if (v[@"max_price"]) m[@"real_max_price"] = v[@"max_price"];
        if (v[@"real_stock"]) m[@"real_stock"] = v[@"real_stock"];
        if (v[@"listed"]) m[@"listed"] = v[@"listed"];
        if (v[@"in_stock"]) m[@"in_stock"] = v[@"in_stock"];
        if (v[@"verified_at"]) m[@"verified_at"] = v[@"verified_at"];
        if (v[@"method"]) m[@"verify_method"] = v[@"method"];
        [result addObject:m];
    }
    return result;
}

static void SearchAll(NSString *query, BOOL force, HubSearchBlock done) {
    NSString *key = [query lowercaseString];
    if (!force) {
        [HubCacheLock() lock];
        NSDictionary *cached = HubCache()[key];
        [HubCacheLock() unlock];
        if (cached && [[NSDate date] timeIntervalSinceDate:cached[@"at"]] < kSearchCacheTTL) {
            NSArray *items = OverlayVerifiedPrices(cached[@"items"]);
            done(items, cached[@"status"], YES, cached[@"fetched_at"] ?: StampFromDate(cached[@"at"]));
            return;
        }
    }

    dispatch_group_t group = dispatch_group_create();
    NSMutableArray *all = [NSMutableArray array];
    NSMutableDictionary *status = [NSMutableDictionary dictionary];
    NSLock *lock = [NSLock new];

    void (^record)(NSString *, NSArray *, BOOL, NSInteger, NSString *, NSDate *) =
    ^(NSString *name, NSArray *offers, BOOL throttled, NSInteger cooldownLeft, NSString *errMsg, NSDate *t0) {
        NSInteger ms = (NSInteger)([[NSDate date] timeIntervalSinceDate:t0] * 1000.0);
        [lock lock];
        @try {
            if (offers.count) [all addObjectsFromArray:offers];
            BOOL hasErr = (errMsg.length > 0);
            BOOL ok = !throttled && !hasErr;
            NSString *detail = @"";
            if (throttled) {
                detail = [NSString stringWithFormat:@"源站限流或需要人机验证，自动冷却剩余约 %ld 秒",
                          (long)(cooldownLeft > 0 ? cooldownLeft : (NSInteger)kAggCooldownSeconds)];
            } else if (hasErr) {
                detail = errMsg;
            }
            status[name] = @{
                @"count": @(offers.count),
                @"ok": @(ok),
                @"throttled": @(throttled),
                @"cooldown": @(cooldownLeft),
                @"error": detail,
                @"ms": @(ms),
            };
        } @catch (NSException *e) {
            fprintf(stderr, "record exception: %s\n", e.reason.UTF8String ?: "?");
        }
        [lock unlock];
    };

    NSInteger maxP = CurrentMaxPages();

    if (IsSourceEnabled(@"cardnav")) {
        dispatch_group_enter(group);
        NSMutableArray *cardnav = [NSMutableArray array];
        NSDate *tCardnav = [NSDate date];
        FetchCardnav(query, 1, MIN(maxP + 1, 5), cardnav, ^(BOOL throttled, NSInteger cd, NSString *err) {
            record(@"cardnav", cardnav, throttled, cd, err, tCardnav);
            dispatch_group_leave(group);
        });
    }

    if (IsSourceEnabled(@"ldxp")) {
        dispatch_group_enter(group);
        NSMutableArray *ldxp = [NSMutableArray array];
        NSDate *tLdxp = [NSDate date];
        FetchLdxp(query, 1, maxP, ldxp, ^(BOOL throttled, NSInteger cd, NSString *err) {
            record(@"ldxp", ldxp, throttled, cd, err, tLdxp);
            dispatch_group_leave(group);
        });
    }

    if (IsSourceEnabled(@"lowb")) {
        dispatch_group_enter(group);
        NSMutableArray *lowb = [NSMutableArray array];
        NSDate *tLowb = [NSDate date];
        FetchLowb(query, 1, maxP, lowb, ^(BOOL throttled, NSInteger cd, NSString *err) {
            record(@"lowb", lowb, throttled, cd, err, tLowb);
            dispatch_group_leave(group);
        });
    }

    if (IsSourceEnabled(@"aiprobe")) {
        dispatch_group_enter(group);
        NSMutableArray *aiprobe = [NSMutableArray array];
        NSDate *tAiprobe = [NSDate date];
        FetchAiprobe(query, 1, maxP, aiprobe, ^(BOOL throttled, NSInteger cd, NSString *err) {
            record(@"aiprobe", aiprobe, throttled, cd, err, tAiprobe);
            dispatch_group_leave(group);
        });
    }

    if (IsSourceEnabled(@"business")) {
        dispatch_group_enter(group);
        NSMutableArray *business = [NSMutableArray array];
        NSDate *tBusiness = [NSDate date];
        FetchBusiness(force, business, ^(BOOL throttled, NSInteger cd, NSString *err) {
            record(@"business", business, throttled, cd, err, tBusiness);
            dispatch_group_leave(group);
        });
    }

    if (IsSourceEnabled(@"priceai")) {
        dispatch_group_enter(group);
        NSMutableArray *priceai = [NSMutableArray array];
        NSDate *tPriceai = [NSDate date];
        FetchPriceai(query, force, priceai, ^(BOOL throttled, NSInteger cd, NSString *err) {
            record(@"priceai", priceai, throttled, cd, err, tPriceai);
            dispatch_group_leave(group);
        });
    }

    if (IsSourceEnabled(@"shuka")) {
        dispatch_group_enter(group);
        NSMutableArray *shuka = [NSMutableArray array];
        NSDate *tShuka = [NSDate date];
        FetchShuka(query, force, shuka, ^(BOOL throttled, NSInteger cd, NSString *err) {
            record(@"shuka", shuka, throttled, cd, err, tShuka);
            dispatch_group_leave(group);
        });
    }

    dispatch_group_notify(group, dispatch_get_main_queue(), ^{
      @try {
        // 按 URL 合并：优先取最新采集时间的价格与库存（消灭“旧缓存僵尸低价盖掉新实价”）
        NSMutableDictionary<NSString *, NSMutableDictionary *> *merged = [NSMutableDictionary dictionary];
        for (NSDictionary *offer in all) {
            NSString *url = [offer[@"url"] isKindOfClass:[NSString class]] ? offer[@"url"] : nil;
            if (!url.length) continue;
            NSString *dedupeKey = [url lowercaseString];
            NSMutableDictionary *existing = merged[dedupeKey];
            if (!existing) {
                NSMutableDictionary *copy = [offer mutableCopy];
                copy[@"sources"] = [@[offer[@"source"] ?: @""] mutableCopy];
                copy[@"alt_min_price"] = offer[@"price"];
                copy[@"alt_max_price"] = offer[@"price"];
                merged[dedupeKey] = copy;
                continue;
            }

            double newPrice = [offer[@"price"] doubleValue];
            double oldPrice = [existing[@"price"] doubleValue];
            double minP = MIN([existing[@"alt_min_price"] doubleValue], newPrice);
            double maxP = MAX([existing[@"alt_max_price"] doubleValue], newPrice);

            NSMutableArray *srcs = existing[@"sources"];
            if (offer[@"source"] && ![srcs containsObject:offer[@"source"]]) {
                [srcs addObject:offer[@"source"]];
            }

            NSInteger newTs = [offer[@"updated_ts"] integerValue];
            NSInteger oldTs = [existing[@"updated_ts"] integerValue];

            BOOL preferNew = NO;
            if (newTs > oldTs + 60) {
                preferNew = YES;
            } else if (oldTs > newTs + 60) {
                preferNew = NO;
            } else {
                // 时间相近时：优先保留有明确库存的，其次价格更低
                BOOL newHasStock = [offer[@"stock"] isKindOfClass:[NSNumber class]];
                BOOL oldHasStock = [existing[@"stock"] isKindOfClass:[NSNumber class]];
                if (newHasStock && !oldHasStock) preferNew = YES;
                else if (!newHasStock && oldHasStock) preferNew = NO;
                else preferNew = (newPrice < oldPrice);
            }

            NSMutableDictionary *winner = preferNew ? [offer mutableCopy] : existing;
            NSDictionary *loser = preferNew ? existing : offer;

            winner[@"sources"] = srcs;
            winner[@"alt_min_price"] = @(minP);
            winner[@"alt_max_price"] = @(maxP);
            BOOL mergedBiz = [winner[@"business"] boolValue] || [loser[@"business"] boolValue];
            winner[@"business"] = @(mergedBiz);
            BOOL mergedSuspect = [winner[@"suspect"] boolValue] || [loser[@"suspect"] boolValue];
            winner[@"suspect"] = @(mergedSuspect);
            winner[@"in_stock"] = @((BOOL)[winner[@"in_stock"] boolValue]);
            winner[@"tier"] = @(MAX([winner[@"tier"] integerValue], [loser[@"tier"] integerValue]));
            if (![winner[@"warranty"] length] && [loser[@"warranty"] length]) {
                winner[@"warranty"] = loser[@"warranty"];
            }
            if (![winner[@"delivery"] length] && [loser[@"delivery"] length]) {
                winner[@"delivery"] = loser[@"delivery"];
            }
            if (![winner[@"stock"] isKindOfClass:[NSNumber class]] && [loser[@"stock"] isKindOfClass:[NSNumber class]]) {
                winner[@"stock"] = loser[@"stock"];
            }
            if (![winner[@"telegram"] length] && [loser[@"telegram"] length]) {
                winner[@"telegram"] = loser[@"telegram"];
            }
            if (![winner[@"shop"] length] && [loser[@"shop"] length]) {
                winner[@"shop"] = loser[@"shop"];
            }
            merged[dedupeKey] = winner;
        }

        NSArray *rawItems = merged.allValues;
        NSDate *finishedAt = [NSDate date];
        NSString *stamp = StampFromDate(finishedAt);
        NSDictionary *statusCopy = [status copy];

        [HubCacheLock() lock];
        HubCache()[key] = @{
            @"at": finishedAt,
            @"fetched_at": stamp,
            @"items": rawItems,
            @"status": statusCopy,
        };
        if (HubCache().count > 40) {
            NSString *oldestKey = nil;
            NSDate *oldestDate = nil;
            for (NSString *k in HubCache()) {
                NSDate *d = HubCache()[k][@"at"];
                if (!oldestDate || (d && [d compare:oldestDate] == NSOrderedAscending)) {
                    oldestDate = d;
                    oldestKey = k;
                }
            }
            if (oldestKey) [HubCache() removeObjectForKey:oldestKey];
        }
        [HubCacheLock() unlock];

        done(OverlayVerifiedPrices(rawItems), statusCopy, NO, stamp);
      } @catch (NSException *e) {
        fprintf(stderr, "SearchAll notify exception: %s\n%s\n",
                e.name.UTF8String ?: "?", e.reason.UTF8String ?: "?");
      }
    });
}

#pragma mark - 单条按需实价核验引擎（WKWebView 真实浏览器内核 + 五重防封 IP 护盾）

typedef void (^VerifyResultBlock)(NSDictionary *result);

static NSString *const kVerifyBlockerRules = @"[{\"trigger\":{\"url-filter\":\".*\",\"resource-type\":[\"image\",\"media\",\"font\",\"svg-document\"]},\"action\":{\"type\":\"block\"}}]";

/// 注入到隐藏 WKWebView 的只读价格观测脚本：拦截 SPA 自身商品 JSON 响应 + 兜底解析已渲染 DOM
static NSString *const kVerifyObserverJS = @"(function(){\n"
"  if (window.__hubObs) return;\n"
"  window.__hubObs = { apiPrice: null, apiMaxPrice: null, apiStock: null, apiListed: null, wafStatus: 0, done: false };\n"
"  const O = window.__hubObs;\n"
"  function num(v){ if (typeof v === 'number' && isFinite(v)) return v; if (typeof v === 'string'){ const m = v.replace(/,/g,'').match(/\\d+(?:\\.\\d{1,2})?/); if (m) return parseFloat(m[0]); } return null; }\n"
"  function inspectObj(obj, depth){\n"
"    if (!obj || typeof obj !== 'object' || depth > 5) return;\n"
"    if (Array.isArray(obj)){\n"
"      const prices = []; let stockSum = 0; let hasStock = false;\n"
"      for (const it of obj){\n"
"        if (it && typeof it === 'object'){\n"
"          const p = num(it.price ?? it.actual_price ?? it.sale_price ?? it.sell_price ?? it.goods_price ?? it.retail_price);\n"
"          if (p !== null && p > 0 && p < 100000) prices.push(p);\n"
"          const s = num(it.stock ?? it.in_stock ?? it.stock_count ?? it.stock_num ?? it.goods_stock ?? it.card_count ?? it.cards_count ?? it.available_stock ?? it.surplus ?? it.kucun ?? it.quantity);\n"
"          if (s !== null && s >= 0){ stockSum += Math.floor(s); hasStock = true; }\n"
"        }\n"
"      }\n"
"      if (prices.length >= 1 && O.apiPrice === null){\n"
"        O.apiPrice = Math.min(...prices);\n"
"        const mx = Math.max(...prices);\n"
"        if (mx > O.apiPrice) O.apiMaxPrice = mx;\n"
"        if (hasStock) O.apiStock = stockSum;\n"
"      }\n"
"      for (const it of obj.slice(0, 8)) inspectObj(it, depth + 1);\n"
"      return;\n"
"    }\n"
"    const keys = Object.keys(obj);\n"
"    const looksProduct = keys.some(k => /goods|product|item|title|name|sku|spec|stock|card_count|in_stock|sell_price|actual_price/i.test(k));\n"
"    if (looksProduct){\n"
"      const p = num(obj.actual_price ?? obj.real_price ?? obj.sale_price ?? obj.sell_price ?? obj.goods_price ?? obj.price ?? obj.min_price ?? obj.retail_price);\n"
"      if (p !== null && p > 0 && p < 100000 && O.apiPrice === null){\n"
"        O.apiPrice = p;\n"
"        const mx = num(obj.max_price);\n"
"        if (mx !== null && mx > p) O.apiMaxPrice = mx;\n"
"      }\n"
"      const s = num(obj.in_stock ?? obj.stock ?? obj.stock_count ?? obj.stock_num ?? obj.goods_stock ?? obj.card_count ?? obj.cards_count ?? obj.available_stock ?? obj.surplus ?? obj.inventory ?? obj.kucun ?? obj.rest_stock ?? obj.unused_count);\n"
"      if (s !== null && s >= 0 && O.apiStock === null) O.apiStock = Math.floor(s);\n"
"      if (obj.is_open === 0 || obj.is_open === false || obj.status === 0 || obj.status === 'off' || obj.on_sale === false || obj.deleted === true){\n"
"        O.apiListed = false;\n"
"      } else if (O.apiPrice !== null && O.apiListed === null){\n"
"        O.apiListed = true;\n"
"      }\n"
"    }\n"
"    for (const k of keys){\n"
"      if (/^(data|goods|product|item|info|detail|result|skus|specs|variants|options)$/i.test(k)){\n"
"        inspectObj(obj[k], depth + 1);\n"
"      }\n"
"    }\n"
"  }\n"
"  const origFetch = window.fetch;\n"
"  if (origFetch){\n"
"    window.fetch = function(){\n"
"      return origFetch.apply(this, arguments).then(function(res){\n"
"        try {\n"
"          if ([403,428,429,503,520,521,522,525].includes(res.status)) O.wafStatus = res.status;\n"
"          const ct = (res.headers && res.headers.get('content-type')) || '';\n"
"          if (res.ok && ct.includes('json')){\n"
"            res.clone().json().then(j => inspectObj(j, 0)).catch(()=>{});\n"
"          }\n"
"        } catch(_){}\n"
"        return res;\n"
"      });\n"
"    };\n"
"  }\n"
"  const origOpen = XMLHttpRequest.prototype.open;\n"
"  const origSend = XMLHttpRequest.prototype.send;\n"
"  XMLHttpRequest.prototype.open = function(m, u){ this.__u = u; return origOpen.apply(this, arguments); };\n"
"  XMLHttpRequest.prototype.send = function(){\n"
"    this.addEventListener('load', function(){\n"
"      try {\n"
"        if ([403,428,429,503,520,521,522,525].includes(this.status)) O.wafStatus = this.status;\n"
"        if (this.status === 200 && this.responseText && this.responseText.trim().startsWith('{')){\n"
"          inspectObj(JSON.parse(this.responseText), 0);\n"
"        }\n"
"      } catch(_){}\n"
"    });\n"
"    return origSend.apply(this, arguments);\n"
"  };\n"
"  window.__hubExtract = function(){\n"
"    const text = (document.body && document.body.innerText) ? document.body.innerText : '';\n"
"    const title = document.title || '';\n"
"    const wafRe = /请完成验证|Just a moment|Attention Required|Access denied|Cloudflare|请求过于频繁|访问过于频繁|Error\\s*520|人机验证|安全验证/i;\n"
"    if (O.wafStatus || wafRe.test(title) || wafRe.test(text.slice(0, 1200))){\n"
"      return JSON.stringify({ waf: true, status: O.wafStatus || 403 });\n"
"    }\n"
"    const goneRe = /商品已下架|该商品已下架|商品不存在|商品已删除|已下架|找不到该商品/;\n"
"    if (O.apiListed === false || goneRe.test(text.slice(0, 2000))){\n"
"      return JSON.stringify({ ok: true, listed: false, in_stock: false, price: O.apiPrice, stock: 0, method: O.apiListed === false ? 'api' : 'dom' });\n"
"    }\n"
"    if (O.apiPrice !== null){\n"
"      let stockVal = O.apiStock;\n"
"      if (stockVal === null && text.length > 10){\n"
"        const sm = text.slice(0, 2500).match(/(?:库存|剩余|可售|现货)[：:\\s]*(\\d{1,6})/);\n"
"        if (sm) stockVal = parseInt(sm[1], 10);\n"
"      }\n"
"      const soldOut = (stockVal === 0) || /已售罄|暂无库存|库存不足/.test(text.slice(0, 2000));\n"
"      return JSON.stringify({ ok: true, listed: true, in_stock: !soldOut, price: O.apiPrice, max_price: O.apiMaxPrice, stock: stockVal, method: 'api' });\n"
"    }\n"
"    // DOM 兜底：优先找带 price/amount/money 类名的非删除线元素\n"
"    let domPrice = null;\n"
"    const els = document.querySelectorAll('[class*=\"price\" i], [class*=\"money\" i], [class*=\"amount\" i], [id*=\"price\" i]');\n"
"    for (const el of els){\n"
"      const st = getComputedStyle(el);\n"
"      if (st.display === 'none' || st.visibility === 'hidden' || st.textDecorationLine.includes('line-through')) continue;\n"
"      const tag = el.tagName;\n"
"      if (tag === 'DEL' || tag === 'S') continue;\n"
"      const t = (el.innerText || '').trim();\n"
"      if (!t || t.length > 40) continue;\n"
"      const m = t.match(/[¥￥]\\s*(\\d+(?:\\.\\d{1,2})?)/) || t.match(/^(\\d+(?:\\.\\d{1,2})?)\\s*元?$/);\n"
"      if (m){ const v = parseFloat(m[1]); if (v > 0 && v < 100000){ domPrice = v; break; } }\n"
"    }\n"
"    if (domPrice === null && text.length > 20){\n"
"      const m = text.slice(0, 2500).match(/[¥￥]\\s*(\\d+(?:\\.\\d{1,2})?)/);\n"
"      if (m){ const v = parseFloat(m[1]); if (v > 0 && v < 100000) domPrice = v; }\n"
"    }\n"
"    if (domPrice !== null){\n"
"      let domStock = null;\n"
"      const sm = text.slice(0, 2500).match(/(?:库存|剩余|可售)[：:\\s]*(\\d{1,6})/);\n"
"      if (sm) domStock = parseInt(sm[1], 10);\n"
"      const soldOut = (domStock === 0) || /已售罄|暂无库存|库存不足/.test(text.slice(0, 2000));\n"
"      return JSON.stringify({ ok: true, listed: true, in_stock: !soldOut, price: domPrice, stock: domStock, method: 'dom' });\n"
"    }\n"
"    return JSON.stringify({ pending: true });\n"
"  };\n"
"})();";

@interface HubLiveVerifier : NSObject <WKNavigationDelegate>
@property (nonatomic, strong) WKWebView *webView;
@property (nonatomic, assign) BOOL busy;
@property (nonatomic, assign) BOOL rulesReady;
@property (nonatomic, copy) NSString *activeURL;
@property (nonatomic, copy) NSString *activeHost;
@property (nonatomic, copy) VerifyResultBlock activeDone;
@property (nonatomic, assign) NSInteger pollCount;
@property (nonatomic, assign) NSInteger activeSeq;
@end

@implementation HubLiveVerifier

+ (instancetype)shared {
    static HubLiveVerifier *inst;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ inst = [HubLiveVerifier new]; });
    return inst;
}

- (void)ensureWebView:(dispatch_block_t)ready {
    if (self.webView && self.rulesReady) {
        ready();
        return;
    }
    WKWebViewConfiguration *cfg = [WKWebViewConfiguration new];
    WKUserScript *script = [[WKUserScript alloc] initWithSource:kVerifyObserverJS
                                                  injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                               forMainFrameOnly:YES];
    [cfg.userContentController addUserScript:script];
    cfg.websiteDataStore = [WKWebsiteDataStore defaultDataStore];

    [[WKContentRuleListStore defaultStore]
        compileContentRuleListForIdentifier:@"com.axoxe.hub.verify.lightweight"
                     encodedContentRuleList:kVerifyBlockerRules
                          completionHandler:^(WKContentRuleList *list, NSError *error) {
        (void)error;
        if (list) [cfg.userContentController addContentRuleList:list];
        self.webView = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, 1024, 720) configuration:cfg];
        self.webView.customUserAgent = kSafariUA;
        self.webView.navigationDelegate = self;
        self.rulesReady = YES;
        ready();
    }];
}

- (void)verifyURL:(NSString *)rawURL completion:(VerifyResultBlock)done {
    InitShieldStorage();
    NSString *normURL = NormalizeOfferURL(rawURL);
    NSURL *url = [NSURL URLWithString:normURL];
    NSString *scheme = url.scheme.lowercaseString;
    NSString *host = url.host.lowercaseString;
    if (!url || !host.length || (![scheme isEqualToString:@"http"] && ![scheme isEqualToString:@"https"])) {
        done(@{@"ok": @NO, @"url": normURL ?: @"", @"error": @"商品链接格式无效"});
        return;
    }

    // 1. 优先命中 30 分钟本地持久化实价缓存（0 请求）
    NSDictionary *cached = CachedVerifyForURL(normURL);
    if (cached) {
        NSMutableDictionary *res = [cached mutableCopy];
        res[@"ok"] = @YES;
        res[@"url"] = normURL;
        res[@"from_cache"] = @YES;
        done(res);
        return;
    }

    // 2. 全局单飞串行检查（严禁并发）
    if (self.busy) {
        done(@{@"ok": @NO, @"url": normURL, @"blocked": @YES,
               @"error": @"正在核实另一条商品，为保护 IP 已禁止并发，请稍候"});
        return;
    }

    // 3. 五重防封护盾配额 & 熔断检查
    NSTimeInterval now = [[NSDate date] timeIntervalSince1970];
    NSString *blockReason = nil;
    NSInteger retryAfter = 0;

    [gShieldLock lock];
    double wafUntil = [gShopWafUntil[host] doubleValue];
    if (wafUntil > now) {
        retryAfter = (NSInteger)ceil(wafUntil - now);
        blockReason = [NSString stringWithFormat:@"%@ 已触发风控熔断，保护 IP 冷却剩余 %ld 分钟",
                       host, (long)MAX(1, (retryAfter + 59) / 60)];
    }
    if (!blockReason) {
        double globalWait = kVerifyMinGapGlobal - (now - gLastGlobalVerifyTs);
        if (globalWait > 0.1) {
            retryAfter = (NSInteger)ceil(globalWait);
            blockReason = [NSString stringWithFormat:@"防封节流中，请 %ld 秒后再核实下一条", (long)retryAfter];
        }
    }
    NSMutableArray *hits = gShopHits[host];
    if (!hits) {
        hits = [NSMutableArray array];
        gShopHits[host] = hits;
    }
    if (!blockReason) {
        NSInteger in10m = 0, in1h = 0;
        double lastHostTs = 0;
        for (NSNumber *t in hits) {
            double age = now - t.doubleValue;
            if (age < 600.0) in10m++;
            if (age < 3600.0) in1h++;
            if (t.doubleValue > lastHostTs) lastHostTs = t.doubleValue;
        }
        double hostGap = gVerifyMinGapSameHost - (now - lastHostTs);
        if (hostGap > 0.1) {
            retryAfter = (NSInteger)ceil(hostGap);
            blockReason = [NSString stringWithFormat:@"同域名 %@ 冷却中，请 %ld 秒后再试", host, (long)retryAfter];
        } else if (in10m >= gVerifyMaxPerHost10Min) {
            retryAfter = 600;
            blockReason = [NSString stringWithFormat:@"%@ 10 分钟安全配额（%ld 次）已满，暂停核实以防封 IP",
                           host, (long)gVerifyMaxPerHost10Min];
        } else if (in1h >= kVerifyMaxPerHostHour) {
            retryAfter = 1800;
            blockReason = [NSString stringWithFormat:@"%@ 1 小时安全配额（%ld 次）已满，请直接浏览器查看",
                           host, (long)kVerifyMaxPerHostHour];
        }
    }
    if (!blockReason) {
        // 记入配额（加 0~2s 抖动记录）
        gLastGlobalVerifyTs = now + ((double)(arc4random_uniform(1500)) / 1000.0);
        [hits addObject:@(now)];
        PersistShieldStateLocked();
    }
    [gShieldLock unlock];

    if (blockReason) {
        done(@{@"ok": @NO, @"url": normURL, @"blocked": @YES,
               @"retry_after": @(retryAfter), @"error": blockReason});
        return;
    }

    self.busy = YES;
    self.activeURL = normURL;
    self.activeHost = host;
    self.activeDone = done;
    self.pollCount = 0;
    self.activeSeq += 1;
    NSInteger seq = self.activeSeq;

    __weak typeof(self) weakSelf = self;
    [self ensureWebView:^{
        dispatch_async(dispatch_get_main_queue(), ^{
            if (!weakSelf || seq != weakSelf.activeSeq) return;
            NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url
                                                               cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                                           timeoutInterval:14];
            [weakSelf.webView loadRequest:req];
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.8 * NSEC_PER_SEC)),
                           dispatch_get_main_queue(), ^{
                [weakSelf pollExtraction:seq];
            });
        });
    }];
}

- (void)finishWithResult:(NSDictionary *)res seq:(NSInteger)seq {
    if (seq != self.activeSeq || !self.busy) return;
    self.busy = NO;
    VerifyResultBlock cb = self.activeDone;
    self.activeDone = nil;
    [self.webView stopLoading];
    [self.webView loadHTMLString:@"" baseURL:nil];
    if (cb) cb(res);
}

- (void)tripWafForHost:(NSString *)host statusCode:(NSInteger)code seq:(NSInteger)seq {
    InitShieldStorage();
    NSTimeInterval until = [[NSDate date] timeIntervalSince1970] + kVerifyWafCooldown;
    [gShieldLock lock];
    gShopWafUntil[host] = @(until);
    PersistShieldStateLocked();
    [gShieldLock unlock];

    [self finishWithResult:@{
        @"ok": @NO,
        @"url": self.activeURL ?: @"",
        @"waf": @YES,
        @"blocked": @YES,
        @"http_status": @(code),
        @"error": [NSString stringWithFormat:@"%@ 返回风控/验证（HTTP %ld），已自动熔断 60 分钟保护 IP",
                   host, (long)code],
    } seq:seq];
}

- (void)webView:(WKWebView *)webView
    decidePolicyForNavigationResponse:(WKNavigationResponse *)navigationResponse
                      decisionHandler:(void (^)(WKNavigationResponsePolicy))decisionHandler {
    (void)webView;
    if (navigationResponse.isForMainFrame && [navigationResponse.response isKindOfClass:[NSHTTPURLResponse class]]) {
        NSInteger code = [(NSHTTPURLResponse *)navigationResponse.response statusCode];
        if (code == 403 || code == 428 || code == 429 || code == 503 ||
            code == 520 || code == 521 || code == 522 || code == 525) {
            decisionHandler(WKNavigationResponsePolicyCancel);
            [self tripWafForHost:self.activeHost statusCode:code seq:self.activeSeq];
            return;
        }
    }
    decisionHandler(WKNavigationResponsePolicyAllow);
}

- (void)webView:(WKWebView *)webView didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    (void)webView; (void)navigation;
    if (!self.busy || error.code == NSURLErrorCancelled) return;
    [self finishWithResult:@{
        @"ok": @NO,
        @"url": self.activeURL ?: @"",
        @"error": [NSString stringWithFormat:@"页面加载失败：%@", ErrorSummary(error)],
    } seq:self.activeSeq];
}

- (void)pollExtraction:(NSInteger)seq {
    if (seq != self.activeSeq || !self.busy) return;
    if (self.pollCount++ > 26) { // ~12 秒超时
        [self finishWithResult:@{
            @"ok": @NO,
            @"url": self.activeURL ?: @"",
            @"error": @"页面未渲染出标准价格结构，建议直接点开原链核对",
        } seq:seq];
        return;
    }

    __weak typeof(self) weakSelf = self;
    [self.webView evaluateJavaScript:@"window.__hubExtract ? window.__hubExtract() : '{\"pending\":true}'"
                   completionHandler:^(id result, NSError *error) {
        (void)error;
        if (!weakSelf || seq != weakSelf.activeSeq || !weakSelf.busy) return;
        NSDictionary *parsed = nil;
        if ([result isKindOfClass:[NSString class]]) {
            parsed = [NSJSONSerialization JSONObjectWithData:[result dataUsingEncoding:NSUTF8StringEncoding]
                                                     options:0 error:nil];
        }
        if ([parsed[@"waf"] boolValue]) {
            [weakSelf tripWafForHost:weakSelf.activeHost
                          statusCode:[parsed[@"status"] integerValue] ?: 403
                                 seq:seq];
            return;
        }
        if ([parsed[@"ok"] boolValue]) {
            NSString *nowStr = StampFromDate([NSDate date]);
            NSTimeInterval nowTs = [[NSDate date] timeIntervalSince1970];
            NSMutableDictionary *entry = [@{
                @"listed": @([parsed[@"listed"] boolValue]),
                @"in_stock": @([parsed[@"in_stock"] boolValue]),
                @"verified_at": nowStr,
                @"verified_ts": @(nowTs),
                @"method": parsed[@"method"] ?: @"dom",
            } mutableCopy];
            if ([parsed[@"price"] isKindOfClass:[NSNumber class]]) {
                entry[@"real_price"] = parsed[@"price"];
            }
            if ([parsed[@"max_price"] isKindOfClass:[NSNumber class]]) {
                entry[@"max_price"] = parsed[@"max_price"];
            }
            if ([parsed[@"stock"] isKindOfClass:[NSNumber class]]) {
                entry[@"real_stock"] = parsed[@"stock"];
            }

            [gShieldLock lock];
            gVerifyCache[[weakSelf.activeURL lowercaseString]] = entry;
            PersistVerifyCacheLocked();
            [gShieldLock unlock];

            NSMutableDictionary *out = [entry mutableCopy];
            out[@"ok"] = @YES;
            out[@"url"] = weakSelf.activeURL ?: @"";
            out[@"from_cache"] = @NO;
            [weakSelf finishWithResult:out seq:seq];
            return;
        }

        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.45 * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{
            [weakSelf pollExtraction:seq];
        });
    }];
}

@end

#pragma mark - WebKit 桥

@interface HubBridge : NSObject <WKScriptMessageHandler>
@property (nonatomic, weak) WKWebView *webView;
@property (nonatomic, assign) NSInteger token;
@property (nonatomic, strong) NSArray *items;
@property (nonatomic, strong) NSDictionary *status;
@property (nonatomic, assign) BOOL fromCache;
@property (nonatomic, copy) NSString *fetchedAt;
@end

@implementation HubBridge

- (void)userContentController:(WKUserContentController *)controller
      didReceiveScriptMessage:(WKScriptMessage *)message {
    (void)controller;
    if ([message.name isEqualToString:@"search"]) {
        [self handleSearch:message.body];
    } else if ([message.name isEqualToString:@"verify"]) {
        [self handleVerify:message.body];
    } else if ([message.name isEqualToString:@"shield"]) {
        [self handleShield:message.body];
    } else if ([message.name isEqualToString:@"settings"]) {
        if ([message.body isKindOfClass:[NSDictionary class]]) {
            ApplyRuntimeSettings(message.body);
            [self pushShield];
        }
    } else if ([message.name isEqualToString:@"channels"]) {
        NSDictionary *b = [message.body isKindOfClass:[NSDictionary class]] ? message.body : @{};
        NSString *type = [b[@"type"] isKindOfClass:[NSString class]] ? b[@"type"] : @"tg";
        BOOL force = [b[@"force"] boolValue];
        __weak typeof(self) weakSelf = self;
        if ([type isEqualToString:@"relays"]) {
            FetchRelaysDirectory(force, ^(NSDictionary *payload) {
                [weakSelf evalCallback:@"hubChannels" payload:payload];
            });
        } else {
            FetchSuppliersDirectory(force, ^(NSDictionary *payload) {
                [weakSelf evalCallback:@"hubChannels" payload:payload];
            });
        }
    } else if ([message.name isEqualToString:@"tgPreview"]) {
        NSString *url = [message.body isKindOfClass:[NSDictionary class]] ? message.body[@"url"] : message.body;
        __weak typeof(self) weakSelf = self;
        VerifyPublicTelegramChannel(url, ^(NSDictionary *res) {
            [weakSelf evalCallback:@"hubTgPreview" payload:res];
        });
    } else if ([message.name isEqualToString:@"openExternal"]) {
        [self handleOpenExternal:message.body];
    }
}

- (NSString *)queryFromBody:(id)body {
    NSString *query = nil;
    if ([body isKindOfClass:[NSDictionary class]]) query = body[@"q"];
    else if ([body isKindOfClass:[NSString class]]) query = body;
    if (![query isKindOfClass:[NSString class]]) return @"";
    return [query stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
}

- (BOOL)forceFromBody:(id)body {
    if ([body isKindOfClass:[NSDictionary class]]) return [body[@"force"] boolValue];
    return NO;
}

- (void)evalCallback:(NSString *)fnName payload:(NSDictionary *)payload {
    dispatch_async(dispatch_get_main_queue(), ^{
        NSData *data = [NSJSONSerialization dataWithJSONObject:payload ?: @{} options:0 error:nil];
        if (!data) return;
        NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
        NSString *script = [NSString stringWithFormat:@"window.%@ && window.%@(JSON.parse(%@)); void 0;",
                            fnName, fnName, JSLiteral(json)];
        [self.webView evaluateJavaScript:script completionHandler:nil];
    });
}

- (void)pushShield {
    [self evalCallback:@"hubShield" payload:ShieldStatusSnapshot()];
}

- (void)handleSearch:(id)body {
    NSString *query = [self queryFromBody:body];
    if (!query.length) return;
    BOOL force = [self forceFromBody:body];

    self.token += 1;
    NSInteger token = self.token;
    __weak typeof(self) weakSelf = self;

    SearchAll(query, force, ^(NSArray *items, NSDictionary *status, BOOL fromCache, NSString *fetchedAt) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (token != weakSelf.token) return;
            weakSelf.items = items ?: @[];
            weakSelf.status = status ?: @{};
            weakSelf.fromCache = fromCache;
            weakSelf.fetchedAt = fetchedAt ?: StampFromDate([NSDate date]);
            [weakSelf push];
            [weakSelf pushShield];
        });
    });
}

- (void)handleVerify:(id)body {
    NSString *url = nil;
    if ([body isKindOfClass:[NSDictionary class]]) url = body[@"url"];
    else if ([body isKindOfClass:[NSString class]]) url = body;
    if (![url isKindOfClass:[NSString class]] || !url.length) return;

    __weak typeof(self) weakSelf = self;
    [[HubLiveVerifier shared] verifyURL:url completion:^(NSDictionary *result) {
        [weakSelf evalCallback:@"hubVerifyResult" payload:result];
        [weakSelf pushShield];
    }];
}

- (void)handleShield:(id)body {
    NSString *action = [body isKindOfClass:[NSDictionary class]] ? body[@"action"] : @"get";
    if ([action isEqualToString:@"clear_cache"]) {
        ClearVerifyPriceCacheOnly();
    }
    [self pushShield];
}

- (void)handleOpenExternal:(id)body {
    NSString *urlStr = [body isKindOfClass:[NSDictionary class]] ? body[@"url"] : body;
    if (![urlStr isKindOfClass:[NSString class]]) return;
    NSURL *url = [NSURL URLWithString:urlStr];
    NSString *scheme = url.scheme.lowercaseString;
    if (url && ([scheme isEqualToString:@"http"] || [scheme isEqualToString:@"https"])) {
        [[NSWorkspace sharedWorkspace] openURL:url];
    }
}

- (void)push {
    NSDictionary *payload = @{
        @"items": self.items ?: @[],
        @"status": self.status ?: @{},
        @"cached": @(self.fromCache),
        @"fetched_at": self.fetchedAt ?: StampFromDate([NSDate date]),
        @"shield": ShieldStatusSnapshot(),
    };
    [self evalCallback:@"hubRender" payload:payload];
}

@end

#pragma mark - 原生透明标题栏拖曳区（修复 WKWebView 全尺寸窗口无法拖动）

@interface HubTitlebarDragView : NSView
@end

@implementation HubTitlebarDragView

- (BOOL)mouseDownCanMoveWindow {
    return YES;
}

- (void)mouseDown:(NSEvent *)event {
    if (event.clickCount == 2) {
        [self.window performZoom:nil];
        return;
    }
    [self.window performWindowDragWithEvent:event];
}

@end

#pragma mark - 应用

@interface AppDelegate : NSObject <NSApplicationDelegate, WKNavigationDelegate>
@property (nonatomic, strong) NSWindow *window;
@property (nonatomic, strong) WKWebView *webView;
@property (nonatomic, strong) HubBridge *bridge;
@end

@implementation AppDelegate

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    (void)notification;
    [self buildMenu];

    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    self.bridge = [HubBridge new];
    [config.userContentController addScriptMessageHandler:self.bridge name:@"search"];
    [config.userContentController addScriptMessageHandler:self.bridge name:@"verify"];
    [config.userContentController addScriptMessageHandler:self.bridge name:@"shield"];
    [config.userContentController addScriptMessageHandler:self.bridge name:@"settings"];
    [config.userContentController addScriptMessageHandler:self.bridge name:@"channels"];
    [config.userContentController addScriptMessageHandler:self.bridge name:@"tgPreview"];
    [config.userContentController addScriptMessageHandler:self.bridge name:@"openExternal"];

    self.webView = [[WKWebView alloc] initWithFrame:NSZeroRect configuration:config];
    self.webView.navigationDelegate = self;
    self.bridge.webView = self.webView;

    NSRect frame = NSMakeRect(0, 0, 1380, 900);
    self.window = [[NSWindow alloc]
        initWithContentRect:frame
                  styleMask:(NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                             NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable |
                             NSWindowStyleMaskFullSizeContentView)
                    backing:NSBackingStoreBuffered
                      defer:NO];
    self.window.title = @"AI 卡网聚合搜索";
    self.window.titleVisibility = NSWindowTitleHidden;
    self.window.titlebarAppearsTransparent = YES;
    self.window.movableByWindowBackground = YES;
    self.window.minSize = NSMakeSize(1020, 640);

    NSView *container = [[NSView alloc] initWithFrame:frame];
    container.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;

    self.webView.frame = container.bounds;
    self.webView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    [container addSubview:self.webView];

    // 顶部 28px 原生透明标题栏拖曳条（避让左侧 76px 交通灯，支持拖动窗口 + 双击缩放）
    CGFloat barH = 28.0;
    CGFloat leftPad = 76.0;
    HubTitlebarDragView *dragBar = [[HubTitlebarDragView alloc]
        initWithFrame:NSMakeRect(leftPad, frame.size.height - barH, frame.size.width - leftPad, barH)];
    dragBar.autoresizingMask = NSViewWidthSizable | NSViewMinYMargin;
    [container addSubview:dragBar positioned:NSWindowAbove relativeTo:self.webView];

    self.window.contentView = container;
    [self.window center];
    [self.window makeKeyAndOrderFront:nil];

    NSURL *page = [[NSBundle mainBundle] URLForResource:@"index" withExtension:@"html"];
    if (page) {
        [self.webView loadFileURL:page allowingReadAccessToURL:[page URLByDeletingLastPathComponent]];
    }

    [NSApp activateIgnoringOtherApps:YES];
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender {
    (void)sender;
    return YES;
}

- (void)refreshSearch:(id)sender {
    (void)sender;
    [self.webView evaluateJavaScript:@"if (window.hubForceRefresh) window.hubForceRefresh(); void 0;"
                   completionHandler:nil];
}

- (void)focusSearch:(id)sender {
    (void)sender;
    [self.webView evaluateJavaScript:
        @"var q = document.getElementById('q'); if (q) { q.focus(); q.select(); } void 0;"
                   completionHandler:nil];
}

- (void)openSettings:(id)sender {
    (void)sender;
    [self.webView evaluateJavaScript:@"if (window.hubOpenSettings) window.hubOpenSettings(); void 0;"
                   completionHandler:nil];
}

- (void)openCommandPalette:(id)sender {
    (void)sender;
    [self.webView evaluateJavaScript:@"if (window.hubOpenCommand) window.hubOpenCommand(); void 0;"
                   completionHandler:nil];
}

- (void)webView:(WKWebView *)webView
    decidePolicyForNavigationAction:(WKNavigationAction *)action
                    decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
    (void)webView;
    if (action.navigationType == WKNavigationTypeLinkActivated && action.request.URL) {
        NSString *scheme = action.request.URL.scheme.lowercaseString;
        if ([scheme isEqualToString:@"http"] || [scheme isEqualToString:@"https"]) {
            [[NSWorkspace sharedWorkspace] openURL:action.request.URL];
            decisionHandler(WKNavigationActionPolicyCancel);
            return;
        }
    }
    decisionHandler(WKNavigationActionPolicyAllow);
}

- (void)buildMenu {
    NSMenu *mainMenu = [NSMenu new];

    NSMenuItem *appItem = [NSMenuItem new];
    NSMenu *appMenu = [NSMenu new];
    [appMenu addItemWithTitle:@"关于 AI 卡网聚合搜索"
                       action:@selector(orderFrontStandardAboutPanel:)
                keyEquivalent:@""];
    [appMenu addItemWithTitle:@"偏好设置…" action:@selector(openSettings:) keyEquivalent:@","];
    [appMenu addItem:[NSMenuItem separatorItem]];
    [appMenu addItemWithTitle:@"隐藏" action:@selector(hide:) keyEquivalent:@"h"];
    [appMenu addItemWithTitle:@"退出" action:@selector(terminate:) keyEquivalent:@"q"];
    appItem.submenu = appMenu;
    [mainMenu addItem:appItem];

    NSMenuItem *editItem = [NSMenuItem new];
    NSMenu *editMenu = [[NSMenu alloc] initWithTitle:@"编辑"];
    [editMenu addItemWithTitle:@"撤销" action:@selector(undo:) keyEquivalent:@"z"];
    [editMenu addItemWithTitle:@"重做" action:@selector(redo:) keyEquivalent:@"Z"];
    [editMenu addItem:[NSMenuItem separatorItem]];
    [editMenu addItemWithTitle:@"剪切" action:@selector(cut:) keyEquivalent:@"x"];
    [editMenu addItemWithTitle:@"拷贝" action:@selector(copy:) keyEquivalent:@"c"];
    [editMenu addItemWithTitle:@"粘贴" action:@selector(paste:) keyEquivalent:@"v"];
    [editMenu addItemWithTitle:@"全选" action:@selector(selectAll:) keyEquivalent:@"a"];
    editItem.submenu = editMenu;
    [mainMenu addItem:editItem];

    NSMenuItem *viewItem = [NSMenuItem new];
    NSMenu *viewMenu = [[NSMenu alloc] initWithTitle:@"视图"];
    [viewMenu addItemWithTitle:@"强制刷新" action:@selector(refreshSearch:) keyEquivalent:@"r"];
    [viewMenu addItemWithTitle:@"聚焦搜索框" action:@selector(focusSearch:) keyEquivalent:@"l"];
    [viewMenu addItemWithTitle:@"命令面板" action:@selector(openCommandPalette:) keyEquivalent:@"k"];
    viewItem.submenu = viewMenu;
    [mainMenu addItem:viewItem];

    NSMenuItem *windowItem = [NSMenuItem new];
    NSMenu *windowMenu = [[NSMenu alloc] initWithTitle:@"窗口"];
    [windowMenu addItemWithTitle:@"最小化" action:@selector(miniaturize:) keyEquivalent:@"m"];
    [windowMenu addItemWithTitle:@"缩放" action:@selector(zoom:) keyEquivalent:@""];
    windowItem.submenu = windowMenu;
    [mainMenu addItem:windowItem];

    NSApp.mainMenu = mainMenu;
}

@end

#pragma mark - 快照自检模式

@interface HubSnapshotter : NSObject <WKNavigationDelegate>
@property (nonatomic, strong) NSWindow *window;
@property (nonatomic, strong) WKWebView *webView;
@property (nonatomic, strong) HubBridge *bridge;
@property (nonatomic, copy) NSString *query;
@property (nonatomic, copy) NSString *outPath;
@property (nonatomic, copy) NSString *theme;
@property (nonatomic, assign) NSInteger polls;
@end

@implementation HubSnapshotter

- (void)start {
    NSRect frame = NSMakeRect(0, 0, 1380, 920);
    self.window = [[NSWindow alloc] initWithContentRect:frame
                                             styleMask:NSWindowStyleMaskBorderless
                                               backing:NSBackingStoreBuffered
                                                 defer:NO];
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    self.bridge = [HubBridge new];
    [config.userContentController addScriptMessageHandler:self.bridge name:@"search"];
    [config.userContentController addScriptMessageHandler:self.bridge name:@"verify"];
    [config.userContentController addScriptMessageHandler:self.bridge name:@"shield"];
    [config.userContentController addScriptMessageHandler:self.bridge name:@"settings"];
    [config.userContentController addScriptMessageHandler:self.bridge name:@"channels"];
    [config.userContentController addScriptMessageHandler:self.bridge name:@"tgPreview"];
    [config.userContentController addScriptMessageHandler:self.bridge name:@"openExternal"];

    self.webView = [[WKWebView alloc] initWithFrame:frame configuration:config];
    self.webView.navigationDelegate = self;
    self.bridge.webView = self.webView;
    self.window.contentView = self.webView;
    [self.window orderBack:nil];

    NSURL *page = [[NSBundle mainBundle] URLForResource:@"index" withExtension:@"html"];
    if (!page) {
        fprintf(stderr, "找不到 index.html\n");
        exit(1);
    }
    [self.webView loadFileURL:page allowingReadAccessToURL:[page URLByDeletingLastPathComponent]];
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    (void)navigation;
    NSString *themeJS = @"";
    if ([self.theme isEqualToString:@"dark"]) {
        themeJS = @"if (window.hubSetTheme) window.hubSetTheme('dark'); document.documentElement.classList.add('dark');";
    } else if ([self.theme isEqualToString:@"light"]) {
        themeJS = @"if (window.hubSetTheme) window.hubSetTheme('light'); document.documentElement.classList.remove('dark');";
    }
    NSString *script = [NSString stringWithFormat:
        @"%@ if (window.hubSearch) window.hubSearch(%@, false); void 0;",
        themeJS, JSLiteral(self.query ?: @"team")];
    [webView evaluateJavaScript:script completionHandler:^(id result, NSError *error) {
        (void)result;
        if (error) fprintf(stderr, "触发搜索失败: %s\n", error.localizedDescription.UTF8String);
    }];
    [self poll];
}

- (void)poll {
    if (self.polls++ > 160) {
        fprintf(stderr, "等不到结果，超时\n");
        [self shoot];
        return;
    }
    __weak typeof(self) weakSelf = self;
    NSString *probe = @"JSON.stringify({ready: document.body.dataset.ready === '1', "
                       "rows: document.querySelectorAll('tbody tr').length})";
    [self.webView evaluateJavaScript:probe
                   completionHandler:^(id result, NSError *error) {
        (void)error;
        NSDictionary *state = nil;
        if ([result isKindOfClass:[NSString class]]) {
            state = [NSJSONSerialization JSONObjectWithData:[result dataUsingEncoding:NSUTF8StringEncoding]
                                                    options:0 error:nil];
        }
        BOOL ready = [state[@"ready"] boolValue];
        if (ready) {
            if (weakSelf.theme.length) {
                NSString *applyTheme = [NSString stringWithFormat:
                    @"if (window.hubSetTheme) window.hubSetTheme(%@); void 0;",
                    JSLiteral(weakSelf.theme)];
                [weakSelf.webView evaluateJavaScript:applyTheme completionHandler:nil];
            }
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.8 * NSEC_PER_SEC)),
                           dispatch_get_main_queue(), ^{ [weakSelf shoot]; });
            return;
        }
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.5 * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{ [weakSelf poll]; });
    }];
}

- (void)shoot {
    __weak typeof(self) weakSelf = self;
    [self.webView takeSnapshotWithConfiguration:[WKSnapshotConfiguration new]
                             completionHandler:^(NSImage *image, NSError *error) {
        if (!image) {
            fprintf(stderr, "快照失败: %s\n", error.localizedDescription.UTF8String);
            exit(1);
        }
        NSBitmapImageRep *rep = [NSBitmapImageRep imageRepWithData:image.TIFFRepresentation];
        NSData *png = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
        [png writeToFile:weakSelf.outPath atomically:YES];
        printf("快照已写入 %s（%lu 字节）\n", weakSelf.outPath.UTF8String, (unsigned long)png.length);
        exit(0);
    }];
}

@end

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        NSSetUncaughtExceptionHandler(&HubUncaughtHandler);

        if (argc > 2 && strcmp(argv[1], "--verify") == 0) {
            [NSApplication sharedApplication];
            [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
            NSString *url = [NSString stringWithUTF8String:argv[2]];
            [[HubLiveVerifier shared] verifyURL:url completion:^(NSDictionary *result) {
                NSData *data = [NSJSONSerialization dataWithJSONObject:result options:0 error:nil];
                printf("%s\n", [[[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] UTF8String]);
                exit(0);
            }];
            [NSApp run];
            return 0;
        }

        if (argc > 3 && strcmp(argv[1], "--snapshot") == 0) {
            [NSApplication sharedApplication];
            [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
            HubSnapshotter *snap = [HubSnapshotter new];
            snap.query = [NSString stringWithUTF8String:argv[2]];
            snap.outPath = [NSString stringWithUTF8String:argv[3]];
            if (argc > 4) snap.theme = [NSString stringWithUTF8String:argv[4]];
            [snap start];
            [NSApp run];
            return 0;
        }

        if (argc > 2 && strcmp(argv[1], "--test-channels") == 0) {
            NSString *kind = [NSString stringWithUTF8String:argv[2]];
            void (^finish)(NSDictionary *) = ^(NSDictionary *payload) {
                NSData *data = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
                printf("%s\n", [[[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] UTF8String]);
                CFRunLoopStop(CFRunLoopGetMain());
            };
            if ([kind isEqualToString:@"relays"]) {
                FetchRelaysDirectory(YES, finish);
            } else {
                FetchSuppliersDirectory(YES, finish);
            }
            CFRunLoopRun();
            return 0;
        }

        if (argc > 2 && strcmp(argv[1], "--selftest") == 0) {
            NSString *query = [NSString stringWithUTF8String:argv[2]];
            SearchAll(query, NO, ^(NSArray *items, NSDictionary *status, BOOL fromCache, NSString *fetchedAt) {
                NSDictionary *summary = @{
                    @"query": query,
                    @"count": @(items.count),
                    @"cached": @(fromCache),
                    @"fetched_at": fetchedAt ?: @"",
                    @"status": status ?: @{},
                    @"sample": items.count ? items.firstObject : @{},
                };
                NSData *data = [NSJSONSerialization dataWithJSONObject:summary options:0 error:nil];
                printf("%s\n", [[[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] UTF8String]);
                CFRunLoopStop(CFRunLoopGetMain());
            });
            CFRunLoopRun();
            return 0;
        }

        NSApplication *app = [NSApplication sharedApplication];
        AppDelegate *delegate = [AppDelegate new];
        app.delegate = delegate;
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        [app run];
    }
    return 0;
}
