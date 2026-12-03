import { randomBytes } from 'node:crypto'
import { hashPassword } from '../backend/security.js'

const password = randomBytes(24).toString('base64url')
console.log('Admin login password (save in your password manager)', password)
console.log('Admin database password (substitute into ADMIN_DATABASE_URL)', randomBytes(24).toString('base64url'))
console.log('ADMIN_PASSWORD_HASH=' + await hashPassword(password))
console.log('ADMIN_SESSION_SECRET=' + randomBytes(32).toString('hex'))
