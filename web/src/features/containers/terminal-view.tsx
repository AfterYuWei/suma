import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { PlugZap, RefreshCw, Unplug } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '../../components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { useI18n } from '../../lib/i18n'
import { useUIStore } from '../../stores/ui'
import { demoMode } from '../../lib/api'

const shellOptions = ['/bin/sh', '/bin/bash', '/bin/ash'] as const

export function TerminalView({ nodeID, nodeName, containerId, containerName }: { nodeID: string; nodeName?: string; containerId: string; containerName?: string }) {
  const host = useRef<HTMLDivElement>(null)
  const dark = useUIStore((state) => state.resolvedDark)
  const { language } = useI18n()
  const zh = language === 'zh-CN'
  const [shell, setShell] = useState<string>('/bin/sh')
  const [connected, setConnected] = useState(true)
  const [sessionEpoch, setSessionEpoch] = useState(0)
  const [status, setStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting')

  useEffect(() => {
    const container = host.current
    if (!container) return
    container.replaceChildren()
    const styles = getComputedStyle(document.documentElement)
    const terminal = new Terminal({ cursorBlink: true, convertEol: true, fontFamily: '"JetBrains Mono", "HarmonyOS Sans SC", ui-monospace, monospace', fontSize: 12, theme: {
      background: styles.getPropertyValue('--background'),
      foreground: styles.getPropertyValue('--foreground'),
      cursor: styles.getPropertyValue('--primary'),
      selectionBackground: styles.getPropertyValue('--accent'),
    } })
    terminal.open(container)
    let resizeSocket: WebSocket | null = null
    const resize = new ResizeObserver(([entry]) => { const cols = Math.max(40, Math.floor(entry.contentRect.width / 7.25)); const rows = Math.max(10, Math.floor(entry.contentRect.height / 17)); terminal.resize(cols, rows); if (resizeSocket?.readyState === WebSocket.OPEN) resizeSocket.send(JSON.stringify({ type: 'resize', cols, rows })) })
    resize.observe(container)

    if (!connected) {
      setStatus('disconnected')
      terminal.write(`\x1b[90m${zh ? '终端会话已断开，点击「重新连接」恢复。' : 'Session disconnected. Click Reconnect to resume.'}\x1b[0m\r\n`)
      return () => { resize.disconnect(); terminal.dispose(); container.replaceChildren() }
    }

    if (demoMode) {
      setStatus('connected')
      const targetName = containerName || containerId.slice(0, 12)
      const targetNode = nodeName || nodeID
      terminal.write(`\x1b[32mSUMA Demo Terminal\x1b[0m\r\nContainer: ${targetName} · Node: ${targetNode} · Shell: ${shell}\r\n$ `)
      let lineBuffer = ''
      let lastData = ''
      let lastAt = 0
      const input = terminal.onData((data) => {
        const now = performance.now()
        if (data === lastData && now - lastAt < 12) return
        lastData = data
        lastAt = now
        if (data === '\r') {
          const cmd = lineBuffer.trim()
          lineBuffer = ''
          if (cmd === 'whoami') terminal.write('\r\nroot\r\n$ ')
          else if (cmd === 'pwd') terminal.write('\r\n/app\r\n$ ')
          else if (cmd === 'ls') terminal.write('\r\nbin  etc  app  var  tmp\r\n$ ')
          else if (cmd === 'help') terminal.write('\r\nDemo commands: ls, pwd, whoami, clear, exit\r\n$ ')
          else if (cmd === 'clear') { terminal.clear(); terminal.write('$ ') }
          else if (cmd === 'exit') { setConnected(false) }
          else if (cmd) terminal.write(`\r\n\x1b[90m[demo] executed: ${cmd}\x1b[0m\r\n$ `)
          else terminal.write('\r\n$ ')
        } else if (data === '\u007f') {
          if (lineBuffer.length > 0) {
            lineBuffer = lineBuffer.slice(0, -1)
            terminal.write('\b \b')
          }
        } else if (data >= ' ') {
          lineBuffer += data
          terminal.write(data)
        }
      })
      terminal.focus()
      return () => { resize.disconnect(); input.dispose(); terminal.dispose(); container.replaceChildren() }
    }

    setStatus('connecting')
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(`${protocol}//${location.host}/ws/nodes/${encodeURIComponent(nodeID)}/containers/${containerId}/terminal?shell=${encodeURIComponent(shell)}`)
    resizeSocket = socket
    socket.binaryType = 'arraybuffer'
    socket.onopen = () => { setStatus('connected'); terminal.focus() }
    socket.onmessage = (event) => terminal.write(typeof event.data === 'string' ? event.data : new Uint8Array(event.data))
    let disposed = false
    socket.onclose = () => { if (!disposed) { setStatus('disconnected'); terminal.write('\r\n\x1b[90mSession disconnected\x1b[0m') } }
    const input = terminal.onData((data) => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'input', data })) })
    return () => { disposed = true; socket.onmessage = null; socket.onclose = null; resize.disconnect(); input.dispose(); socket.close(); terminal.dispose(); container.replaceChildren() }
  }, [nodeID, nodeName, containerId, containerName, dark, shell, connected, sessionEpoch, zh])

  return <div className="flex w-full flex-col gap-3">
    <div className="flex flex-wrap items-center gap-2">
      <span className="inline-flex items-center gap-2 text-sm">
        <span className={`size-2 rounded-full ${status === 'connected' ? 'bg-emerald-500' : status === 'connecting' ? 'bg-amber-500' : 'bg-muted-foreground/40'}`} aria-hidden="true" />
        {status === 'connected' ? (zh ? '已连接' : 'Connected') : status === 'connecting' ? (zh ? '连接中…' : 'Connecting…') : (zh ? '已断开' : 'Disconnected')}
      </span>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <Select value={shell} modal={false} onValueChange={(next) => { if (next) { setShell(String(next)); setConnected(true); setSessionEpoch((n) => n + 1) } }}>
          <SelectTrigger size="sm" className="w-32 font-mono text-xs" aria-label={zh ? '选择 Shell' : 'Select shell'}><SelectValue /></SelectTrigger>
          <SelectContent>
            {shellOptions.map((item) => <SelectItem key={item} value={item} className="font-mono text-xs">{item}</SelectItem>)}
          </SelectContent>
        </Select>
        {connected ? (
          <>
            <Button variant="outline" size="sm" onClick={() => setSessionEpoch((n) => n + 1)}><RefreshCw />{zh ? '重连' : 'Reconnect'}</Button>
            <Button variant="outline" size="sm" onClick={() => setConnected(false)}><Unplug />{zh ? '断开' : 'Disconnect'}</Button>
          </>
        ) : (
          <Button variant="outline" size="sm" onClick={() => { setConnected(true); setSessionEpoch((n) => n + 1) }}><PlugZap />{zh ? '重新连接' : 'Reconnect'}</Button>
        )}
      </div>
    </div>
    <div ref={host} className="h-[56vh] overflow-hidden rounded-md bg-background ring-1 ring-border/50" />
  </div>
}
