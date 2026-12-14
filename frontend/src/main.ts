import { mount } from 'svelte'
import App from './App.svelte'
import './styles.css'
import { applyTheme, readTheme } from './theme'
import { projectApi } from './wails-project-api'

applyTheme(readTheme())
const app = mount(App, { target: document.getElementById('app')!, props: { projectApi } })

export default app
