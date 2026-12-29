import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

// Fonts, design tokens and Tailwind live in index.css (no ThemeProvider:
// Direction A is fixed, design `04` §4.2).
import "./index.css"
import App from "./App.tsx"

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
