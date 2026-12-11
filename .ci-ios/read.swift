import AppKit
import Foundation
import Vision

guard let image = NSImage(contentsOfFile: CommandLine.arguments[1]) else { exit(1) }
var rect = CGRect(origin: .zero, size: image.size)
guard let raster = image.cgImage(forProposedRect: &rect, context: nil, hints: nil) else { exit(1) }
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["ko-KR", "en-US"]
request.usesLanguageCorrection = false
try VNImageRequestHandler(cgImage: raster).perform([request])
let labels: [[String: Any]] = (request.results ?? []).compactMap {
    guard let text = $0.topCandidates(1).first?.string else { return nil }
    return ["text": text, "x": $0.boundingBox.midX, "y": 1 - $0.boundingBox.midY]
}
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: labels))
