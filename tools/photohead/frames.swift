import AVFoundation
import AppKit
let args = CommandLine.arguments
let url = URL(fileURLWithPath: args[1])
let out = args[2]
let n = Int(args[3]) ?? 16
let asset = AVURLAsset(url: url)
let dur = CMTimeGetSeconds(asset.duration)
print("duration", dur)
if let t = asset.tracks(withMediaType: .video).first { print("size", t.naturalSize, "transform", t.preferredTransform, "fps", t.nominalFrameRate) }
let gen = AVAssetImageGenerator(asset: asset)
gen.appliesPreferredTrackTransform = true
gen.requestedTimeToleranceBefore = .zero
gen.requestedTimeToleranceAfter = .zero
for i in 0..<n {
  let s = dur * (Double(i) + 0.5) / Double(n)
  let time = CMTime(seconds: s, preferredTimescale: 600)
  do {
    let cg = try gen.copyCGImage(at: time, actualTime: nil)
    let rep = NSBitmapImageRep(cgImage: cg)
    let data = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.9])!
    try data.write(to: URL(fileURLWithPath: String(format: "%@/v%02d.jpg", out, i)))
    print(i, String(format: "%.2f", s))
  } catch { print("err", i, error) }
}
