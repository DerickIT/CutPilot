import { mount } from 'svelte';
import Probe from './Probe.svelte';
import './tokens.css';

mount(Probe, { target: document.querySelector('main')! });
