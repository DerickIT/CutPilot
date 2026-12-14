import { mount } from 'svelte'
import App from './App.svelte'
import './styles.css'
import { applyTheme, readTheme } from './theme'

applyTheme(readTheme())
const app = mount(App, { target: document.getElementById('app')! })

export default app
