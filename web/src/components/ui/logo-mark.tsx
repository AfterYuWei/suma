import type { SVGProps } from 'react'
import { cn } from '@/lib/utils'

/** SUMA layered container cube mark. Brand asset; product actions continue to use Lucide. */
export function LogoMark({ className, ...props }: SVGProps<SVGSVGElement>) {
  return <svg
    viewBox="0 0 32 32"
    fill="none"
    aria-hidden="true"
    className={cn('shrink-0', className)}
    {...props}
  >
    <path d="M16 3.6 26.2 9.5 16 15.4 5.8 9.5Z" fill="currentColor" />
    <path d="M5 11.9 14.5 17.4v11L5 22.9Z" fill="currentColor" />
    <path d="M17.5 17.4 27 11.9v4.3l-9.5 5.5Z" fill="currentColor" />
    <path d="M17.5 24.1 27 18.6v4.3l-9.5 5.5Z" fill="currentColor" />
  </svg>
}
