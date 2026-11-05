/**
 * Impressão "direta" na térmica: desenha o cupom (o mesmo HTML), vira imagem preto-e-branco e vai pra impressora em
 * comandos ESC/POS pelo spooler do Windows (datatype RAW), SEM passar pelo driver gráfico.
 *
 * Existe porque o caminho normal (Chromium → driver do Windows) imprime só ~1 cm em branco em algumas térmicas (Goldensky),
 * enquanto iFood/99Food — que falam direto com a impressora — imprimem normal.
 */
const { BrowserWindow } = require("electron");
const { execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const MM_TO_PX = 3.7795;
const DOTS_80MM = 576; // 72 mm úteis a 203 dpi (8 pontos/mm)
const DOTS_58MM = 384; // 48 mm úteis
const BLACK_BELOW_LUMINANCE = 185;
const ROWS_PER_BAND = 240; // algumas impressoras limitam a altura de cada comando de imagem
const PAINT_WAIT_MS = 500;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Renderiza o HTML do cupom na largura do papel e devolve a imagem 1-bit pronta pra ESC/POS. */
async function renderReceiptBitmap(html, widthMm) {
  const dots = widthMm <= 58 ? DOTS_58MM : DOTS_80MM;
  const cssWidth = Math.ceil(widthMm * MM_TO_PX);
  const zoom = dots / cssWidth; // o cupom é desenhado em cssWidth px e ampliado até encher os pontos da cabeça térmica
  const win = new BrowserWindow({ show: false, width: dots, height: 800, useContentSize: true, webPreferences: { sandbox: true } });
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    win.webContents.setZoomFactor(zoom);
    await sleep(PAINT_WAIT_MS);
    const cssHeight = await win.webContents.executeJavaScript("Math.ceil(document.body.offsetHeight)");
    win.setContentSize(dots, Math.max(60, Math.ceil((Number(cssHeight) + 6) * zoom)));
    await sleep(PAINT_WAIT_MS);
    const image = (await win.webContents.capturePage()).resize({ width: dots, quality: "best" });
    const bitmap = image.toBitmap(); // BGRA
    const rows = Math.floor(bitmap.length / (dots * 4));
    return { dots, rows, bits: toMonochrome(bitmap, dots, rows) };
  } finally {
    win.destroy();
  }
}

/** BGRA → 1 bit por ponto (1 = preto), 8 pontos por byte, linha a linha. */
function toMonochrome(bitmap, width, rows) {
  const bytesPerRow = width / 8;
  const bits = Buffer.alloc(bytesPerRow * rows);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const luminance = 0.299 * bitmap[i + 2] + 0.587 * bitmap[i + 1] + 0.114 * bitmap[i];
      if (luminance < BLACK_BELOW_LUMINANCE) bits[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return bits;
}

/** Imagem 1-bit → bytes ESC/POS: iniciar, imagem em faixas (GS v 0), avançar o papel e cortar. */
function buildEscPos({ dots, rows, bits }) {
  const bytesPerRow = dots / 8;
  const parts = [Buffer.from([0x1b, 0x40])]; // ESC @
  for (let start = 0; start < rows; start += ROWS_PER_BAND) {
    const bandRows = Math.min(ROWS_PER_BAND, rows - start);
    parts.push(Buffer.from([0x1d, 0x76, 0x30, 0x00, bytesPerRow & 0xff, bytesPerRow >> 8, bandRows & 0xff, bandRows >> 8])); // GS v 0
    parts.push(bits.subarray(start * bytesPerRow, (start + bandRows) * bytesPerRow));
  }
  parts.push(Buffer.from([0x1b, 0x64, 0x04])); // ESC d 4 — avança 4 linhas pra o cupom passar da faca
  parts.push(Buffer.from([0x1d, 0x56, 0x42, 0x00])); // GS V 66 0 — corte parcial (sem guilhotina é ignorado)
  return Buffer.concat(parts);
}

// Script PowerShell que escreve os bytes direto na fila de impressão (winspool, datatype RAW). Só ASCII de propósito:
// o PowerShell 5.1 lê arquivo sem BOM como ANSI.
const RAW_PS1 = `param([string]$Printer, [string]$Path)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class BhRawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool OpenPrinter(string name, out IntPtr h, IntPtr pd);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool StartDocPrinter(IntPtr h, int level, [In] DOCINFO di);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool WritePrinter(IntPtr h, IntPtr bytes, int count, out int written);
  public static void Send(string printer, byte[] data) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) throw new Exception("Nao consegui abrir a impressora '" + printer + "' (erro " + Marshal.GetLastWin32Error() + ")");
    try {
      DOCINFO di = new DOCINFO(); di.pDocName = "BurgerHub cupom"; di.pDataType = "RAW";
      if (!StartDocPrinter(h, 1, di)) throw new Exception("StartDocPrinter falhou (erro " + Marshal.GetLastWin32Error() + ")");
      try {
        StartPagePrinter(h);
        IntPtr p = Marshal.AllocCoTaskMem(data.Length);
        try {
          Marshal.Copy(data, 0, p, data.Length);
          int written;
          if (!WritePrinter(h, p, data.Length, out written) || written != data.Length) throw new Exception("WritePrinter falhou (erro " + Marshal.GetLastWin32Error() + ")");
        } finally { Marshal.FreeCoTaskMem(p); }
        EndPagePrinter(h);
      } finally { EndDocPrinter(h); }
    } finally { ClosePrinter(h); }
  }
}
"@
if (-not $Printer) { $Printer = (New-Object System.Drawing.Printing.PrinterSettings).PrinterName }
[BhRawPrinter]::Send($Printer, [System.IO.File]::ReadAllBytes($Path))
`;

/** Manda os bytes pra fila da impressora (a escolhida no app; sem escolha, a padrão do Windows). */
function sendRaw(printerName, data) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "burgerhub-print-"));
  const binPath = path.join(dir, "cupom.bin");
  const ps1Path = path.join(dir, "raw-print.ps1");
  fs.writeFileSync(binPath, data);
  fs.writeFileSync(ps1Path, RAW_PS1, "ascii");
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps1Path, "-Printer", printerName || "", "-Path", binPath],
      { windowsHide: true, timeout: 30_000 },
      (error, _stdout, stderr) => {
        fs.rm(dir, { recursive: true, force: true }, () => {});
        if (!error) return resolve({ success: true });
        // O PowerShell devolve um erro enorme (e com acentos quebrados): fica só a frase que o nosso script escreveu.
        const flat = String(stderr || "").replace(/\s+/g, " ");
        const own = /(Nao consegui abrir a impressora '[^']*' \(erro \d+\)|\w+ falhou \(erro \d+\))/.exec(flat);
        resolve({ success: false, reason: (own ? own[1] : flat || error.message).slice(0, 300) });
      },
    );
  });
}

/** Imprime o cupom (HTML) em modo direto ESC/POS. Devolve { success, reason }. */
async function printRaw(html, widthMm, printerName) {
  try {
    const bitmap = await renderReceiptBitmap(html, widthMm);
    return await sendRaw(printerName, buildEscPos(bitmap));
  } catch (err) {
    return { success: false, reason: String(err?.message ?? err).slice(0, 300) };
  }
}

module.exports = { printRaw, renderReceiptBitmap, buildEscPos, sendRaw };
