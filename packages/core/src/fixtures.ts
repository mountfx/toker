export const shadcnSchema = {
  color: {
    brand: { 50: 'color', 100: 'color', 200: 'color', 300: 'color', 400: 'color', 500: 'color', 600: 'color', 700: 'color', 800: 'color', 900: 'color', 950: 'color' },
    ocean: { 50: 'color', 100: 'color', 200: 'color', 300: 'color', 400: 'color', 500: 'color', 600: 'color', 700: 'color', 800: 'color', 900: 'color', 950: 'color' },
    neutral: { 50: 'color', 100: 'color', 200: 'color', 300: 'color', 400: 'color', 500: 'color', 600: 'color', 700: 'color', 800: 'color', 900: 'color', 950: 'color' },
    danger: { 50: 'color', 100: 'color', 200: 'color', 300: 'color', 400: 'color', 500: 'color', 600: 'color', 700: 'color', 800: 'color', 900: 'color', 950: 'color' },
    static: { white: '#ffffff', black: '#000000' }
  },
  theme: {
    surface: { light: { $ref: 'color.neutral.50' }, dark: { $ref: 'color.neutral.950' } },
    'surface-raised': { light: { $ref: 'color.neutral.100' }, dark: { $ref: 'color.neutral.900' } },
    content: { light: { $ref: 'color.neutral.950' }, dark: { $ref: 'color.neutral.50' } },
    'muted-surface': { light: { $ref: 'color.neutral.100' }, dark: { $ref: 'color.neutral.800' } },
    'muted-content': { light: { $ref: 'color.neutral.500' }, dark: { $ref: 'color.neutral.400' } },
    'border-hairline': { light: { $ref: 'color.neutral.200' }, dark: { $ref: 'color.neutral.800' } }
  },
  scheme: {
    background: {
      description: 'Page background',
      light: { $ref: 'theme.surface' },
      dark: { $ref: 'theme.surface' }
    },
    foreground: {
      description: 'Default text color',
      light: { $ref: 'theme.content' },
      dark: { $ref: 'theme.content' }
    },
    card: {
      description: 'Card surface',
      light: { $ref: 'theme.surface-raised' },
      dark: { $ref: 'theme.surface-raised' }
    },
    'card-foreground': {
      description: 'Card text color',
      light: { $ref: 'theme.content' },
      dark: { $ref: 'theme.content' }
    },
    popover: {
      description: 'Popover surface',
      light: { $ref: 'color.static.white' },
      dark: { $ref: 'color.neutral.900' }
    },
    'popover-foreground': {
      description: 'Popover text color',
      light: { $ref: 'theme.content' },
      dark: { $ref: 'theme.content' }
    },
    primary: {
      description: 'Primary action color',
      light: {
        brand: { $ref: 'color.brand.600' },
        ocean: { $ref: 'color.ocean.600' }
      },
      dark: {
        brand: { $ref: 'color.brand.400' },
        ocean: { $ref: 'color.ocean.400' }
      }
    },
    'primary-foreground': {
      description: 'Text on primary',
      light: { $ref: 'color.static.white' },
      dark: { $ref: 'color.static.white' }
    },
    secondary: {
      description: 'Secondary action color',
      light: { $ref: 'color.neutral.100' },
      dark: { $ref: 'color.neutral.800' }
    },
    'secondary-foreground': {
      description: 'Text on secondary',
      light: { $ref: 'theme.content' },
      dark: { $ref: 'theme.content' }
    },
    muted: {
      description: 'Muted surface',
      light: { $ref: 'theme.muted-surface' },
      dark: { $ref: 'theme.muted-surface' }
    },
    'muted-foreground': {
      description: 'Muted text color',
      light: { $ref: 'theme.muted-content' },
      dark: { $ref: 'theme.muted-content' }
    },
    accent: {
      description: 'Accent / hover surface',
      light: { $ref: 'color.neutral.100' },
      dark: { $ref: 'color.neutral.800' }
    },
    'accent-foreground': {
      description: 'Accent text color',
      light: { $ref: 'theme.content' },
      dark: { $ref: 'theme.content' }
    },
    destructive: {
      description: 'Destructive action color',
      light: { $ref: 'color.danger.600' },
      dark: { $ref: 'color.danger.400' }
    },
    'destructive-foreground': {
      description: 'Text on destructive',
      light: { $ref: 'color.static.white' },
      dark: { $ref: 'color.static.white' }
    },
    border: {
      description: 'Default border color',
      light: { $ref: 'theme.border-hairline' },
      dark: { $ref: 'theme.border-hairline' }
    },
    input: {
      description: 'Input border color',
      light: { $ref: 'theme.border-hairline' },
      dark: { $ref: 'theme.border-hairline' }
    },
    ring: {
      description: 'Focus ring color',
      light: {
        brand: { $ref: 'color.brand.500' },
        ocean: { $ref: 'color.ocean.500' }
      },
      dark: {
        brand: { $ref: 'color.brand.500' },
        ocean: { $ref: 'color.ocean.500' }
      }
    },
    dimmed: {
      description: 'De-emphasized surface below muted',
      light: { $ref: 'color.neutral.100' },
      dark: { $ref: 'color.neutral.900' }
    },
    'dimmed-foreground': {
      description: 'De-emphasized text color',
      light: { $ref: 'theme.muted-content' },
      dark: { $ref: 'theme.muted-content' }
    },
    elevated: {
      description: 'Surface above card',
      light: { $ref: 'color.static.white' },
      dark: { $ref: 'color.neutral.800' }
    },
    'elevated-foreground': {
      description: 'Text on elevated surface',
      light: { $ref: 'theme.content' },
      dark: { $ref: 'theme.content' }
    }
  },
  mode: {
    background: { $ref: 'scheme.background' },
    foreground: { $ref: 'scheme.foreground' },
    card: { $ref: 'scheme.card' },
    'card-foreground': { $ref: 'scheme.card-foreground' },
    popover: { $ref: 'scheme.popover' },
    'popover-foreground': { $ref: 'scheme.popover-foreground' },
    primary: { $ref: 'scheme.primary' },
    'primary-foreground': { $ref: 'scheme.primary-foreground' },
    secondary: { $ref: 'scheme.secondary' },
    'secondary-foreground': { $ref: 'scheme.secondary-foreground' },
    muted: { $ref: 'scheme.muted' },
    'muted-foreground': { $ref: 'scheme.muted-foreground' },
    accent: { $ref: 'scheme.accent' },
    'accent-foreground': { $ref: 'scheme.accent-foreground' },
    destructive: { $ref: 'scheme.destructive' },
    'destructive-foreground': { $ref: 'scheme.destructive-foreground' },
    border: { $ref: 'scheme.border' },
    input: { $ref: 'scheme.input' },
    ring: { $ref: 'scheme.ring' },
    dimmed: { $ref: 'scheme.dimmed' },
    'dimmed-foreground': { $ref: 'scheme.dimmed-foreground' },
    elevated: { $ref: 'scheme.elevated' },
    'elevated-foreground': { $ref: 'scheme.elevated-foreground' }
  },
  radii: {
    radius: '1rem',
    'radius-sm': { $base: 'radii.radius', $offset: '-4px' },
    'radius-md': { $base: 'radii.radius', $offset: '-2px' },
    'radius-lg': { $base: 'radii.radius', $offset: '0px' },
    'radius-xl': { $base: 'radii.radius', $offset: '4px' }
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
