// Dev-only: boot the real app shell on top of the fake IPC. See README.md in this folder.
import './offline'
import './mock'

void import('../src/main')
