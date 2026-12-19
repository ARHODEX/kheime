import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "../../lib/utils"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-semibold ring-offset-background transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 active:scale-[0.98]",
  {
    variants: {
      variant: {
        default: "bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] hover:bg-[var(--kh-accent-hover)]",
        destructive: "bg-red-600/90 text-white hover:bg-red-500",
        outline: "border border-[var(--kh-border-default)] bg-transparent text-[var(--kh-text-primary)] hover:bg-[var(--kh-bg-surface)] hover:border-[var(--kh-border-strong)]",
        secondary: "bg-[var(--kh-bg-surface)] text-[var(--kh-text-primary)] border border-[var(--kh-border-subtle)] hover:bg-[var(--kh-bg-hover)]",
        ghost: "text-[var(--kh-text-secondary)] hover:bg-[var(--kh-bg-surface)] hover:text-[var(--kh-text-primary)]",
        link: "text-[var(--kh-accent-hover)] underline-offset-4 hover:underline",
        glass: "bg-[var(--kh-bg-surface)]/90 border border-[var(--kh-border-subtle)] text-[var(--kh-text-primary)] hover:bg-[var(--kh-bg-hover)]",
      },
      size: {
        default: "h-10 min-h-[40px] px-4 py-2",
        sm: "h-9 px-3 text-xs",
        lg: "h-12 min-h-[48px] px-6 text-base",
        icon: "h-10 w-10 min-h-[44px] min-w-[44px] rounded-full",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
