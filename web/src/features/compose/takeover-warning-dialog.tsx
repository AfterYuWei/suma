import { AlertTriangle } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../components/ui/dialog'

export function TakeoverWarningDialog({ open, projectName, zh, onOpenChange, onContinue }: { open: boolean; projectName: string; zh: boolean; onOpenChange: (open: boolean) => void; onContinue: () => void }) {
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="sm:max-w-lg">
      <DialogHeader>
        <div className="mb-1 flex size-10 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400"><AlertTriangle /></div>
        <DialogTitle>{zh ? `接管项目：${projectName}` : `Take over project: ${projectName}`}</DialogTitle>
        <DialogDescription>{zh ? '可由 SUMA 自动分析生成配置草稿，或直接粘贴原始 compose.yml。' : 'Generate a draft automatically or paste your original compose.yml directly.'}</DialogDescription>
      </DialogHeader>
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
        <li>{zh ? '接管仅保存配置，不会立即停止或重建现有容器。' : 'Saves configuration only without stopping or recreating containers.'}</li>
        <li>{zh ? '自动草稿不保留原注释、YAML 锚点及表达式；如需原样保留，请直接粘贴原文件。' : 'Auto drafts omit comments, anchors, and expressions; paste originals to keep them.'}</li>
        <li>{zh ? '首次由 SUMA 部署前会再次确认变更。' : 'The first deployment will ask for confirmation again.'}</li>
      </ul>
      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)}>{zh ? '取消' : 'Cancel'}</Button>
        <Button onClick={onContinue}>{zh ? '确认，开始分析' : 'Understand and analyze'}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
