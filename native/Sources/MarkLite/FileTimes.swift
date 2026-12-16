import Foundation

/// File timestamps for the document header, and a save that keeps the creation date.
/// Foundation only: kept free of AppKit / WebKit so `scripts/test_file_times.sh` can compile it alone.
enum FileTimes {
    /// Creation / modification time in JS milliseconds; a key is left out when the system has no value.
    static func times(atPath path: String) -> [String: Any] {
        guard let attrs = try? FileManager.default.attributesOfItem(atPath: path) else { return [:] }
        var out: [String: Any] = [:]
        if let created = attrs[.creationDate] as? Date { out["createdAt"] = created.timeIntervalSince1970 * 1000 }
        if let modified = attrs[.modificationDate] as? Date { out["modifiedAt"] = modified.timeIntervalSince1970 * 1000 }
        return out
    }

    /// An atomic write replaces the file (new inode), which resets its creation date to the moment of saving.
    /// Remember the original creation date and put it back, so saving never rewrites when a note was created.
    /// Restoring is best effort: a failure there never fails the save itself.
    static func writePreservingCreationDate(_ content: String, to url: URL) throws {
        let fm = FileManager.default
        let originalCreation = (try? fm.attributesOfItem(atPath: url.path))?[.creationDate] as? Date
        try content.write(to: url, atomically: true, encoding: .utf8)
        if let originalCreation {
            try? fm.setAttributes([.creationDate: originalCreation], ofItemAtPath: url.path)
        }
    }
}
