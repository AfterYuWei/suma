import { Toast } from '@base-ui/react/toast'
import { CheckCircle2, CircleAlert, Info, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { toastManager } from '@/stores/toast'

function ToastItems() {
  const { toasts } = Toast.useToastManager()
  if (toasts.length === 0) return null
  return (
    <Toast.Portal>
      <Toast.Viewport
        data-slot="toast-viewport"
        className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2 outline-none"
      >
        {toasts.map((item) => {
          const tone = item.type ?? 'info'
          const Icon = tone === 'success' ? CheckCircle2 : tone === 'error' ? CircleAlert : Info
          return (
            <Toast.Root
              key={item.id}
              toast={item}
              data-slot="toast"
              data-tone={tone}
              className={cn(
                'pointer-events-auto flex w-full items-start gap-2.5 rounded-lg bg-popover px-3.5 py-2.5 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/12 transition-all duration-150',
                'data-starting-style:translate-y-2 data-starting-style:opacity-0 data-ending-style:translate-y-2 data-ending-style:opacity-0',
                tone === 'error' && 'ring-destructive/30'
              )}
            >
              <Icon
                aria-hidden="true"
                className={cn(
                  'mt-0.5 size-4 shrink-0',
                  tone === 'success' && 'text-emerald-600 dark:text-emerald-400',
                  tone === 'error' && 'text-destructive',
                  tone === 'info' && 'text-muted-foreground'
                )}
              />
              <Toast.Content className="min-w-0 flex-1 space-y-0.5">
                {item.title && <Toast.Title className="font-medium leading-snug">{item.title}</Toast.Title>}
                {item.description && <Toast.Description className="text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{item.description}</Toast.Description>}
              </Toast.Content>
              <Toast.Close
                aria-label="Close"
                className="-mr-1 -mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-3.5" />
              </Toast.Close>
            </Toast.Root>
          )
        })}
      </Toast.Viewport>
    </Toast.Portal>
  )
}

export function Toaster() {
  return (
    <Toast.Provider toastManager={toastManager} limit={4}>
      <ToastItems />
    </Toast.Provider>
  )
}
