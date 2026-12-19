import * as React from "react"
import { cn } from "../../lib/utils"

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          "flex h-11 min-h-[44px] w-full rounded-lg border border-[var(--kh-border-default)] bg-[var(--kh-bg-surface)] px-3.5 py-2 text-sm text-[var(--kh-text-primary)] placeholder:text-[var(--kh-text-muted)] transition-colors duration-150 focus-visible:outline-none focus-visible:border-[var(--kh-accent)] focus-visible:ring-2 focus-visible:ring-[var(--kh-accent)]/30 disabled:cursor-not-allowed disabled:opacity-50",
          className
        )}
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = "Input"

export { Input }
