import Cocoa
import PDFKit

// PDFKit sends the original vector PDF to the macOS printing system.
let application = NSApplication.shared
application.setActivationPolicy(.accessory)
if CommandLine.arguments.count > 1 && CommandLine.arguments[1] == "--margins" {
    let info = NSPrintInfo.shared.copy() as! NSPrintInfo
    if CommandLine.arguments.count > 2, !CommandLine.arguments[2].isEmpty,
       let selected = NSPrinter(name: CommandLine.arguments[2]) { info.printer = selected }
    info.paperSize = NSSize(width: 595.2756, height: 841.8898)
    let rect = info.imageablePageBounds
    let margins = [rect.minX, rect.minY, info.paperSize.width-rect.maxX, info.paperSize.height-rect.maxY]
    let safeMM = max(0, margins.max() ?? 0)*25.4/72
    let result: [String: Any] = ["margin": min(30, safeMM), "printer": info.printer.name, "paper": "A4"]
    let data = try! JSONSerialization.data(withJSONObject: result)
    print(String(data: data, encoding: .utf8)!)
    exit(0)
}
guard CommandLine.arguments.count >= 2,
      let document = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1])),
      document.pageCount == 1, let page = document.page(at: 0) else {
    fputs("Для печати нужна ровно одна страница PDF.\n", stderr); exit(1)
}
let info = NSPrintInfo.shared.copy() as! NSPrintInfo
let bounds = page.bounds(for: .mediaBox)
info.paperSize = bounds.size
info.topMargin = 0; info.bottomMargin = 0; info.leftMargin = 0; info.rightMargin = 0
info.isHorizontallyCentered = false; info.isVerticallyCentered = false
info.scalingFactor = 1.0
info.horizontalPagination = .clip; info.verticalPagination = .clip
let dict = info.dictionary()
dict[NSPrintInfo.AttributeKey.allPages] = true
dict[NSPrintInfo.AttributeKey.firstPage] = 1
dict[NSPrintInfo.AttributeKey.lastPage] = 1
dict[NSPrintInfo.AttributeKey(rawValue: "NSPrintDuplex")] = 0
if CommandLine.arguments.count > 2, !CommandLine.arguments[2].isEmpty,
   let printer = NSPrinter(name: CommandLine.arguments[2]) { info.printer = printer }
guard let operation = document.printOperation(for: info, scalingMode: .pageScaleNone, autoRotate: false) else {
    fputs("Не удалось подготовить печать PDF.\n", stderr); exit(2)
}
operation.showsPrintPanel = true
operation.showsProgressPanel = true
operation.printPanel.options = [.showsCopies, .showsPaperSize, .showsOrientation, .showsPreview, .showsPrintSelection]
application.activate(ignoringOtherApps: true)
_ = operation.run()
