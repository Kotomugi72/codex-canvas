import AppKit
import SwiftUI
import CoreImage

// 原画只在构建时使用。边缘的纸色延伸到圆角，保留翅尖和尾羽四周的空间。
let folder = URL(fileURLWithPath: CommandLine.arguments[1])
let artwork = CIImage(contentsOf: URL(fileURLWithPath: CommandLine.arguments[2]))!
let paper = artwork.clampedToExtent()
let renderer = CIContext(options: [.useSoftwareRenderer: true])
let space = CGColorSpace(name: CGColorSpace.sRGB)!

// 先为大、小图标各生成一个纸面，所有输出尺寸共享同一组图像。
func renderPaper(_ padding: CGFloat) throws -> CGImage {
    let bleed = artwork.extent.width * padding
    let bounds = artwork.extent.insetBy(dx: -bleed, dy: -bleed).integral
    guard let image = renderer.createCGImage(paper.cropped(to: bounds), from: bounds,
                                              format: .RGBA8, colorSpace: space) else {
        throw CocoaError(.fileReadCorruptFile, userInfo: [NSLocalizedDescriptionKey: "Core Image 无法渲染青鸟图标"])
    }
    return image
}
let compact = try renderPaper(0.025)
let regular = try renderPaper(0.048)

// 在 1024 单位的网格内居中。小尺寸对齐像素边界，减少透明边缘发虚。
func icon(_ pixels: Int) -> Data {
    let scale = CGFloat(pixels) / 1024
    let margin = (100 * scale).rounded() / scale
    let tile = CGRect(x: 0, y: 0, width: 1024, height: 1024).insetBy(dx: margin, dy: margin)
    let mask = RoundedRectangle(cornerRadius: tile.width * 0.225, style: .continuous).path(in: tile).cgPath
    let context = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8,
                            bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    context.scaleBy(x: scale, y: scale)
    context.setAllowsAntialiasing(true)
    context.interpolationQuality = .high

    // 外沿仅留一层浅阴影。缩小显示时略放大鸟形，让轮廓更容易辨认。
    context.saveGState()
    context.setShadow(offset: CGSize(width: 0, height: -9 * scale), blur: 18 * scale,
                      color: NSColor.black.withAlphaComponent(0.19).cgColor)
    context.setFillColor(NSColor.white.cgColor)
    context.addPath(mask)
    context.fillPath()
    context.restoreGState()
    context.addPath(mask)
    context.clip()
    context.draw(pixels <= 64 ? compact : regular, in: tile)
    context.setStrokeColor(NSColor.white.withAlphaComponent(0.75).cgColor)
    context.setLineWidth(6)
    context.addPath(mask)
    context.strokePath()
    return NSBitmapImageRep(cgImage: context.makeImage()!).representation(using: .png, properties: [:])!
}

// 输出 Finder、程序坞和 Retina 显示器使用的十种表示。
for points in [16, 32, 128, 256, 512] {
    for density in [1, 2] {
        let suffix = density == 1 ? "" : "@2x"
        let file = "icon_\(points)x\(points)\(suffix).png"
        try icon(points * density).write(to: folder.appendingPathComponent(file))
    }
}
