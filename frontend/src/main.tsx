import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { createGeneratedWailsInvoker, createTransport, hasWailsBridge } from './transport'

const app = hasWailsBridge()
  ? <App transport={createTransport({ invoker: createGeneratedWailsInvoker() })} />
  : <App />

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {app}
  </StrictMode>,
)
