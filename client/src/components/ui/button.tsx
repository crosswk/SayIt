import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex items-center justify-center whitespace-nowrap rounded-full text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90 active:bg-primary/80",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90 active:bg-destructive/80",
        outline: "border border-input-border bg-background hover:border-foreground/20 hover:bg-accent hover:text-accent-foreground active:bg-accent/40",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80 active:bg-secondary/60",
        ghost: "hover:bg-accent hover:text-accent-foreground active:bg-accent/40",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        // Pill buttons, 32px with 14px text (owner picked option D on the layout comparison page, 2026-12-20;
        // values follow Typeless). "sm" is kept as an alias of the default so older call sites keep working.
        // "xs" is 28px / 12px for buttons tucked into a heading or a card.
        // "lg" (36px, 14px text) is for the welcome guide and other standalone primary actions.
        default: "h-8 gap-1.5 px-3.5 text-sm",
        sm: "h-8 gap-1.5 px-3.5 text-sm",
        xs: "h-7 gap-1.5 px-3 text-xs",
        lg: "h-9 gap-2 px-4 text-sm",
        icon: "h-8 w-8",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
  )
)
Button.displayName = "Button"

export { Button, buttonVariants }
