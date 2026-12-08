import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import type { Receipt } from '@shared/wrapped'

/*
 * The month as a till receipt: every number of the month added up, the title of the month as the
 * total and the games as a barcode (a wide bar for a win, a thin one for a loss). "Copy as image"
 * puts it on the clipboard as a picture, ready to paste into Discord or anywhere else.
 */

const MONO = "Consolas, 'Cascadia Mono', ui-monospace, monospace"
const PAPER = '#f2eee6'
const INK = '#1b1a22'

/** The bars of the barcode: x and width of each, in units of one thin bar. */
function bars(results: boolean[]): { x: number; width: number }[] {
  let x = 0
  return results.map((win) => {
    const bar = { x, width: win ? 3 : 1 }
    x += bar.width + 2
    return bar
  })
}
const barsWidth = (results: boolean[]): number => results.reduce((sum, win) => sum + (win ? 3 : 1) + 2, 0) - 2

/** Draws the receipt on its own canvas (twice the size, so it stays sharp when pasted). */
function drawReceipt(receipt: Receipt, month: string): HTMLCanvasElement {
  const scale = 2
  const width = 380
  const pad = 28
  const line = 24
  const height = pad * 2 + line * (receipt.rows.length + 8) + 40
  const canvas = document.createElement('canvas')
  canvas.width = width * scale
  canvas.height = height * scale
  const g = canvas.getContext('2d')!
  g.scale(scale, scale)
  g.fillStyle = PAPER
  g.fillRect(0, 0, width, height)
  g.fillStyle = INK
  g.textBaseline = 'middle'
  let y = pad + line / 2
  const centre = (text: string, font: string): void => {
    g.font = font
    g.textAlign = 'center'
    g.fillText(text, width / 2, y)
    y += line
  }
  const dashes = (): void => {
    g.font = `14px ${MONO}`
    g.textAlign = 'left'
    g.fillText('-'.repeat(38), pad, y)
    y += line
  }
  const row = (label: string, value: string, font = `15px ${MONO}`): void => {
    g.font = font
    g.textAlign = 'left'
    g.fillText(label, pad, y)
    g.textAlign = 'right'
    g.fillText(value, width - pad, y)
    y += line
  }
  centre('RATIOAI', `bold 20px ${MONO}`)
  centre(month.toUpperCase(), `14px ${MONO}`)
  dashes()
  for (const entry of receipt.rows) row(entry.label, entry.value)
  dashes()
  row('TOTAL', receipt.total, `bold 16px ${MONO}`)
  dashes()
  // the barcode, scaled to fit the paper
  const unit = Math.min(3, (width - pad * 2) / Math.max(1, barsWidth(receipt.barcode)))
  const left = (width - barsWidth(receipt.barcode) * unit) / 2
  for (const bar of bars(receipt.barcode)) g.fillRect(left + bar.x * unit, y - line / 2, bar.width * unit, 54)
  y += 54 + line / 2
  centre('THANK YOU FOR PLAYING', `13px ${MONO}`)
  return canvas
}

export function RecapReceipt({ receipt, month }: { receipt: Receipt; month: string }) {
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  const copy = async (): Promise<void> => {
    try {
      const blob = await new Promise<Blob | null>((resolve) => drawReceipt(receipt, month).toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('no image')
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      setCopied('yes')
    } catch {
      setCopied('no')
    }
  }
  const unit = Math.min(3, 300 / Math.max(1, barsWidth(receipt.barcode)))
  return (
    <div className="flex items-end gap-6">
      <div className="recap-receipt w-80 px-6 pt-5 pb-8 text-sm" style={{ fontFamily: MONO, background: PAPER, color: INK }}>
        <p className="text-center text-lg font-bold tracking-widest">RATIOAI</p>
        <p className="text-center text-xs">{month.toUpperCase()}</p>
        <hr className="recap-receipt-rule" />
        <dl>
          {receipt.rows.map((entry) => (
            <div key={entry.label} className="flex justify-between gap-4 leading-6">
              <dt>{entry.label}</dt>
              <dd className="tabular-nums">{entry.value}</dd>
            </div>
          ))}
        </dl>
        <hr className="recap-receipt-rule" />
        <p className="flex justify-between gap-4 font-bold">
          <span>TOTAL</span>
          <span className="text-right">{receipt.total}</span>
        </p>
        <hr className="recap-receipt-rule" />
        <div
          className="flex h-12 justify-center"
          style={{ gap: 2 * unit }}
          aria-label="Your games as a barcode: wide bars are wins, thin ones losses"
        >
          {receipt.barcode.map((win, index) => (
            <span key={index} style={{ width: (win ? 3 : 1) * unit, background: INK }} />
          ))}
        </div>
        <p className="mt-3 text-center text-xs">THANK YOU FOR PLAYING</p>
      </div>
      <div className="flex flex-col items-start gap-2">
        <button className="btn btn-ghost" onClick={() => void copy()}>
          {copied === 'yes' ? <Check size={15} /> : <Copy size={15} />}
          Copy as image
        </button>
        <span className="text-xs text-white/70" aria-live="polite">
          {copied === 'yes' ? 'Copied – paste it into Discord.' : copied === 'no' ? 'Could not copy the image.' : ''}
        </span>
      </div>
    </div>
  )
}
