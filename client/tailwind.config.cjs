/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: ["class"],
  content: ["./index.html", "./overlay.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        border: "hsl(var(--border))",
        // 层级色（见 src/themes/types.ts）：text-faint / border-divider / bg-panel
        divider: "hsl(var(--divider))",
        faint: "hsl(var(--faint-foreground))",
        panel: "hsl(var(--panel))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
          // strong = 直接画在页面底色上的文字色（对比度达标版），见 src/themes/types.ts
          strong: "hsl(var(--destructive-strong))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        // 区域色
        sidebar: {
          DEFAULT: "hsl(var(--sidebar-bg))",
          border: "hsl(var(--sidebar-border))",
          "item-active": "hsl(var(--sidebar-item-active-bg))",
          "item-hover": "hsl(var(--sidebar-item-hover-bg))",
          text: "hsl(var(--sidebar-text))",
          "text-active": "hsl(var(--sidebar-text-active))",
        },
        titlebar: {
          DEFAULT: "hsl(var(--titlebar-bg))",
          text: "hsl(var(--titlebar-text))",
          "close-hover": "hsl(var(--titlebar-close-hover-bg))",
          "close-hover-text": "hsl(var(--titlebar-close-hover-text))",
        },
        // 表单控件色
        "input-bg": "hsl(var(--input-bg))",
        "input-border": "hsl(var(--input-border))",
        "input-focus-border": "hsl(var(--input-focus-border))",
        "input-focus-ring": "hsl(var(--input-focus-ring))",
        "input-placeholder": "hsl(var(--input-placeholder))",
        // 状态色。三个变体的分工见 src/themes/types.ts：
        //   DEFAULT    = 色块本体（圆点 / 进度条 / 10% 淡底）
        //   foreground = 压在色块本体上的文字
        //   strong     = 直接画在页面或卡片底色上的文字（对比度 ≥4.5:1）
        success: {
          DEFAULT: "hsl(var(--success))",
          foreground: "hsl(var(--success-foreground))",
          strong: "hsl(var(--success-strong))",
        },
        warning: {
          DEFAULT: "hsl(var(--warning))",
          foreground: "hsl(var(--warning-foreground))",
          strong: "hsl(var(--warning-strong))",
        },
        info: {
          DEFAULT: "hsl(var(--info))",
          foreground: "hsl(var(--info-foreground))",
          strong: "hsl(var(--info-strong))",
        },
      },
      // 字号只有六档：2xs 11 / xs 12 / sm 14 / md 15 / base 16 / 2xl 24。lg、xl 和方括号字号不要用。
      fontSize: {
        "2xs": ["0.6875rem", { lineHeight: "1rem" }],
        // 13px：只给设置项名称下面的那句说明用（text-note）。12px 用户嫌小，14px 又和名称分不开
        note: ["0.8125rem", { lineHeight: "1.25rem" }],
        md: ["0.9375rem", { lineHeight: "1.5rem" }],
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
}
