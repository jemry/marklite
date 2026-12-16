import Foundation

struct UpdateReleasePayload: Sendable {
    let currentVersion: String
    let latestVersion: String
    let tagName: String
    let hasUpdate: Bool
    let releaseName: String
    let releaseNotes: String
    let publishedAt: String
    let htmlUrl: String
    let dmgUrl: String
    let zipUrl: String

    func toDictionary() -> [String: Any] {
        [
            "currentVersion": currentVersion,
            "latestVersion": latestVersion,
            "tagName": tagName,
            "hasUpdate": hasUpdate,
            "releaseName": releaseName,
            "releaseNotes": releaseNotes,
            "publishedAt": publishedAt,
            "htmlUrl": htmlUrl,
            "dmgUrl": dmgUrl,
            "zipUrl": zipUrl
        ]
    }
}

enum UpdateChecker {
    static let repo = "wolfsheep/marklite"
    static let releasesPageURL = "https://github.com/wolfsheep/marklite/releases"

    static var currentVersion: String {
        (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? "0.0.0"
    }

    static func normalizeVersion(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.hasPrefix("v") || trimmed.hasPrefix("V") {
            return String(trimmed.dropFirst())
        }
        return trimmed
    }

    /// Compares two semantic version strings (e.g. "0.3.2" vs "0.3.1").
    /// Returns positive if `lhs > rhs`, negative if `lhs < rhs`, 0 if equal.
    static func compareVersions(_ lhs: String, _ rhs: String) -> Int {
        let aParts = normalizeVersion(lhs).split(separator: "-", maxSplits: 1).map(String.init)
        let bParts = normalizeVersion(rhs).split(separator: "-", maxSplits: 1).map(String.init)

        let aNums = aParts[0].split(separator: ".").map { Int($0) ?? 0 }
        let bNums = bParts[0].split(separator: ".").map { Int($0) ?? 0 }
        let maxLen = max(aNums.count, bNums.count)

        for i in 0..<maxLen {
            let av = i < aNums.count ? aNums[i] : 0
            let bv = i < bNums.count ? bNums[i] : 0
            if av != bv { return av - bv }
        }

        let aPre = aParts.count > 1 ? aParts[1] : ""
        let bPre = bParts.count > 1 ? bParts[1] : ""
        if aPre == bPre { return 0 }
        if aPre.isEmpty { return 1 }   // release > pre-release
        if bPre.isEmpty { return -1 }
        return aPre.compare(bPre, options: .numeric).rawValue
    }

    static func checkLatestRelease(
        completion: @escaping @Sendable (Result<UpdateReleasePayload, Error>) -> Void
    ) {
        guard let url = URL(string: "https://api.github.com/repos/\(repo)/releases/latest") else {
            completion(.failure(NSError(domain: "MarkLite.Update", code: -1, userInfo: [
                NSLocalizedDescriptionKey: "无效的更新检查地址"
            ])))
            return
        }

        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 12)
        req.httpMethod = "GET"
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("MarkLite/\(currentVersion)", forHTTPHeaderField: "User-Agent")

        let current = currentVersion
        let task = URLSession.shared.dataTask(with: req) { data, response, error in
            if let error = error {
                completion(.failure(error))
                return
            }

            if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
                let message: String
                if http.statusCode == 404 {
                    message = "尚未发现已发布的正式版本"
                } else if http.statusCode == 403 {
                    message = "GitHub API 访问受限，请稍后再试"
                } else {
                    message = "更新服务返回 HTTP \(http.statusCode)"
                }
                completion(.failure(NSError(domain: "MarkLite.Update", code: http.statusCode, userInfo: [
                    NSLocalizedDescriptionKey: message
                ])))
                return
            }

            guard let data = data,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let tagName = json["tag_name"] as? String else {
                completion(.failure(NSError(domain: "MarkLite.Update", code: -2, userInfo: [
                    NSLocalizedDescriptionKey: "无法解析版本发布信息"
                ])))
                return
            }

            let latestVersion = normalizeVersion(tagName)
            let releaseName = (json["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            let releaseNotes = (json["body"] as? String) ?? ""
            let publishedAt = (json["published_at"] as? String) ?? ""
            let htmlUrl = (json["html_url"] as? String) ?? releasesPageURL

            var dmgUrl = ""
            var zipUrl = ""
            if let assets = json["assets"] as? [[String: Any]] {
                for asset in assets {
                    let name = (asset["name"] as? String)?.lowercased() ?? ""
                    let downloadUrl = (asset["browser_download_url"] as? String) ?? ""
                    guard !downloadUrl.isEmpty else { continue }
                    if name.hasSuffix(".dmg") && dmgUrl.isEmpty {
                        dmgUrl = downloadUrl
                    } else if name.hasSuffix(".zip") && zipUrl.isEmpty {
                        zipUrl = downloadUrl
                    }
                }
            }

            let payload = UpdateReleasePayload(
                currentVersion: current,
                latestVersion: latestVersion,
                tagName: tagName,
                hasUpdate: compareVersions(latestVersion, current) > 0,
                releaseName: (releaseName?.isEmpty == false ? releaseName! : "MarkLite \(tagName)"),
                releaseNotes: releaseNotes,
                publishedAt: publishedAt,
                htmlUrl: htmlUrl,
                dmgUrl: dmgUrl,
                zipUrl: zipUrl
            )
            completion(.success(payload))
        }
        task.resume()
    }
}
