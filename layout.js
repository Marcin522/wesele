import './globals.css'

export const metadata = {
  title: 'Tomasz & Karolina — 04.07.2026',
  description: 'Galeria weselna — prześlij swoje zdjęcia!',
}

export default function RootLayout({ children }) {
  return (
    <html lang="pl">
      <body>{children}</body>
    </html>
  )
}
