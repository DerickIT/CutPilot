import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { createGeneratedWailsInvoker, createTransport } from './transport'

const transport = createTransport({ invoker: createGeneratedWailsInvoker() })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App transport={transport} />
  </StrictMode>,
)
