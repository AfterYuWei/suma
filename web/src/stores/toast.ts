import { Toast } from '@base-ui/react/toast'

export type ToastTone = 'success' | 'error' | 'info'

export const toastManager = Toast.createToastManager()

export const toast = {
  success(title: string, description?: string) {
    return toastManager.add({ title, description, type: 'success', timeout: 3000 })
  },
  error(title: string, description?: string) {
    return toastManager.add({ title, description, type: 'error', timeout: 6000, priority: 'high' })
  },
  info(title: string, description?: string) {
    return toastManager.add({ title, description, type: 'info', timeout: 3500 })
  },
  dismiss(id?: string) {
    toastManager.close(id)
  },
}
