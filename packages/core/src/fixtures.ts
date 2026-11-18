export const shadcnSchema = {
  color: {
    brand: { 50: 'color', 100: 'color', 200: 'color', 300: 'color', 400: 'color', 500: 'color', 600: 'color', 700: 'color', 800: 'color', 900: 'color', 950: 'color' },
    ocean: { 50: 'color', 100: 'color', 200: 'color', 300: 'color', 400: 'color', 500: 'color', 600: 'color', 700: 'color', 800: 'color', 900: 'color', 950: 'color' },
    neutral: { 50: 'color', 100: 'color', 200: 'color', 300: 'color', 400: 'color', 500: 'color', 600: 'color', 700: 'color', 800: 'color', 900: 'color', 950: 'color' },
    danger: { 50: 'color', 100: 'color', 200: 'color', 300: 'color', 400: 'color', 500: 'color', 600: 'color', 700: 'color', 800: 'color', 900: 'color', 950: 'color' },
    static: { white: '#ffffff', black: '#000000' }
  },
  theme: {
    surface: { light: { $path: 'color.neutral.50' }, dark: { $path: 'color.neutral.950' } },
    'surface-raised': { light: { $path: 'color.neutral.100' }, dark: { $path: 'color.neutral.900' } },
    content: { light: { $path: 'color.neutral.950' }, dark: { $path: 'color.neutral.50' } },
    'muted-surface': { light: { $path: 'color.neutral.100' }, dark: { $path: 'color.neutral.800' } },
    'muted-content': { light: { $path: 'color.neutral.500' }, dark: { $path: 'color.neutral.400' } },
    'border-hairline': { light: { $path: 'color.neutral.200' }, dark: { $path: 'color.neutral.800' } }
  },
  scheme: {
    background: {
      description: 'Page background',
      light: { $path: 'theme.surface' },
      dark: { $path: 'theme.surface' }
    },
    foreground: {
      description: 'Default text color',
      light: { $path: 'theme.content' },
      dark: { $path: 'theme.content' }
    },
    card: {
      description: 'Card surface',
      light: { $path: 'theme.surface-raised' },
      dark: { $path: 'theme.surface-raised' }
    },
    'card-foreground': {
      description: 'Card text color',
      light: { $path: 'theme.content' },
      dark: { $path: 'theme.content' }
    },
    popover: {
      description: 'Popover surface',
      light: { $path: 'color.static.white' },
      dark: { $path: 'color.neutral.900' }
    },
    'popover-foreground': {
      description: 'Popover text color',
      light: { $path: 'theme.content' },
      dark: { $path: 'theme.content' }
    },
    primary: {
      description: 'Primary action color',
      light: {
        brand: { $path: 'color.brand.600' },
        ocean: { $path: 'color.ocean.600' }
      },
      dark: {
        brand: { $path: 'color.brand.400' },
        ocean: { $path: 'color.ocean.400' }
      }
    },
    'primary-foreground': {
      description: 'Text on primary',
      light: { $path: 'color.static.white' },
      dark: { $path: 'color.static.white' }
    },
    secondary: {
      description: 'Secondary action color',
      light: { $path: 'color.neutral.100' },
      dark: { $path: 'color.neutral.800' }
    },
    'secondary-foreground': {
      description: 'Text on secondary',
      light: { $path: 'theme.content' },
      dark: { $path: 'theme.content' }
    },
    muted: {
      description: 'Muted surface',
      light: { $path: 'theme.muted-surface' },
      dark: { $path: 'theme.muted-surface' }
    },
    'muted-foreground': {
      description: 'Muted text color',
      light: { $path: 'theme.muted-content' },
      dark: { $path: 'theme.muted-content' }
    },
    accent: {
      description: 'Accent / hover surface',
      light: { $path: 'color.neutral.100' },
      dark: { $path: 'color.neutral.800' }
    },
    'accent-foreground': {
      description: 'Accent text color',
      light: { $path: 'theme.content' },
      dark: { $path: 'theme.content' }
    },
    destructive: {
      description: 'Destructive action color',
      light: { $path: 'color.danger.600' },
      dark: { $path: 'color.danger.400' }
    },
    'destructive-foreground': {
      description: 'Text on destructive',
      light: { $path: 'color.static.white' },
      dark: { $path: 'color.static.white' }
    },
    border: {
      description: 'Default border color',
      light: { $path: 'theme.border-hairline' },
      dark: { $path: 'theme.border-hairline' }
    },
    input: {
      description: 'Input border color',
      light: { $path: 'theme.border-hairline' },
      dark: { $path: 'theme.border-hairline' }
    },
    ring: {
      description: 'Focus ring color',
      light: {
        brand: { $path: 'color.brand.500' },
        ocean: { $path: 'color.ocean.500' }
      },
      dark: {
        brand: { $path: 'color.brand.500' },
        ocean: { $path: 'color.ocean.500' }
      }
    },
    dimmed: {
      description: 'De-emphasized surface below muted',
      light: { $path: 'color.neutral.100' },
      dark: { $path: 'color.neutral.900' }
    },
    'dimmed-foreground': {
      description: 'De-emphasized text color',
      light: { $path: 'theme.muted-content' },
      dark: { $path: 'theme.muted-content' }
    },
    elevated: {
      description: 'Surface above card',
      light: { $path: 'color.static.white' },
      dark: { $path: 'color.neutral.800' }
    },
    'elevated-foreground': {
      description: 'Text on elevated surface',
      light: { $path: 'theme.content' },
      dark: { $path: 'theme.content' }
    },
    scrim: {
      description: 'Dimming overlay for modals',
      light: { $path: 'color.neutral.900', opacity: 0.06 },
      dark: { $path: 'color.static.black', opacity: 0.4 }
    }
  },
  mode: {
    background: { $path: 'scheme.background' },
    foreground: { $path: 'scheme.foreground' },
    card: { $path: 'scheme.card' },
    'card-foreground': { $path: 'scheme.card-foreground' },
    popover: { $path: 'scheme.popover' },
    'popover-foreground': { $path: 'scheme.popover-foreground' },
    primary: { $path: 'scheme.primary' },
    'primary-foreground': { $path: 'scheme.primary-foreground' },
    secondary: { $path: 'scheme.secondary' },
    'secondary-foreground': { $path: 'scheme.secondary-foreground' },
    muted: { $path: 'scheme.muted' },
    'muted-foreground': { $path: 'scheme.muted-foreground' },
    accent: { $path: 'scheme.accent' },
    'accent-foreground': { $path: 'scheme.accent-foreground' },
    destructive: { $path: 'scheme.destructive' },
    'destructive-foreground': { $path: 'scheme.destructive-foreground' },
    border: { $path: 'scheme.border' },
    input: { $path: 'scheme.input' },
    ring: { $path: 'scheme.ring' },
    dimmed: { $path: 'scheme.dimmed' },
    'dimmed-foreground': { $path: 'scheme.dimmed-foreground' },
    elevated: { $path: 'scheme.elevated' },
    'elevated-foreground': { $path: 'scheme.elevated-foreground' },
    scrim: { $path: 'scheme.scrim' }
  },
  radii: {
    radius: '1rem',
    'radius-sm': { $path: 'radii.radius', offset: '-4px' },
    'radius-md': { $path: 'radii.radius', offset: '-2px' },
    'radius-lg': { $path: 'radii.radius', offset: '0px' },
    'radius-xl': { $path: 'radii.radius', offset: '4px' }
  },
  typography: {
    'font-sans': 'Inter, ui-sans-serif, system-ui, sans-serif',
    'font-mono': 'ui-monospace, SFMono-Regular, Menlo, monospace',
    'text-xs': '0.75rem',
    'text-sm': '0.875rem',
    'text-base': '1rem',
    'text-lg': '1.125rem',
    'text-xl': '1.25rem',
    'text-2xl': '1.5rem'
  },
  layout: {
    'spacing-2': '0.5rem',
    'spacing-4': '1rem',
    'spacing-8': '2rem',
    'container-sm': '640px',
    'container-md': '768px',
    'container-lg': '1024px'
  }
} as const

export type ShadcnSchema = typeof shadcnSchema

export const shadcnData = {
  color: {
    brand: {
      50: '#f5f3ff', 100: '#ede9fe', 200: '#ddd6fe', 300: '#c4b5fd', 400: '#a78bfa', 500: '#8b5cf6',
      600: '#7c3aed', 700: '#6d28d9', 800: '#5b21b6', 900: '#4c1d95', 950: '#2e1065'
    },
    ocean: {
      50: '#f0fdfa', 100: '#ccfbf1', 200: '#99f6e4', 300: '#5eead4', 400: '#2dd4bf', 500: '#14b8a6',
      600: '#0d9488', 700: '#0f766e', 800: '#115e59', 900: '#134e4a', 950: '#042f2e'
    },
    neutral: {
      50: '#fafafa', 100: '#f5f5f5', 200: '#e5e5e5', 300: '#d4d4d4', 400: '#a3a3a3', 500: '#737373',
      600: '#525252', 700: '#404040', 800: '#262626', 900: '#171717', 950: '#0a0a0a'
    },
    danger: {
      50: '#fef2f2', 100: '#fee2e2', 200: '#fecaca', 300: '#fca5a5', 400: '#f87171', 500: '#ef4444',
      600: '#dc2626', 700: '#b91c1c', 800: '#991b1b', 900: '#7f1d1d', 950: '#450a0a'
    }
  }
}
