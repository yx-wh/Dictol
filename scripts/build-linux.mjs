import { buildApplication } from './build-application.mjs'

buildApplication('linux', 'x64', process.argv.slice(2), true)
