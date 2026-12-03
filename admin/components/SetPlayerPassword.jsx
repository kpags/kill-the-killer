import React, { useState } from 'react'
import { ApiClient } from 'adminjs'
import { Box, Button, FormGroup, Input, Label, MessageBox } from '@adminjs/design-system'

const api = new ApiClient()

export default function SetPlayerPassword({ record, resource }) {
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState(null)

  async function submit(event) {
    event.preventDefault()
    if (pending) return
    const form = event.currentTarget
    const data = new FormData(form)
    setPending(true)
    setMessage(null)
    try {
      const { data: result } = await api.recordAction({
        resourceId: resource.id, recordId: record.id, actionName: 'setPassword', data,
      })
      if (result.saved) {
        form.reset()
        setMessage({ text: 'Password updated and the player’s sessions were revoked.', variant: 'success' })
      } else {
        setMessage({ text: result.error ?? 'The password could not be updated.', variant: 'danger' })
      }
    } catch {
      setMessage({ text: 'The password could not be updated. Check your admin session and try again.', variant: 'danger' })
    } finally {
      setPending(false)
    }
  }

  return (
    <Box as="form" onSubmit={submit} variant="white" style={{ maxWidth: 540 }}>
      {message && <MessageBox message={message.text} variant={message.variant} />}
      <FormGroup>
        <Label htmlFor="new-player-password" required>New password</Label>
        <Input id="new-player-password" name="password" type="password" autoComplete="new-password"
          minLength={8} maxLength={128} required width={1} />
      </FormGroup>
      <FormGroup>
        <Label htmlFor="confirm-player-password" required>Confirm password</Label>
        <Input id="confirm-player-password" name="confirmPassword" type="password" autoComplete="new-password"
          minLength={8} maxLength={128} required width={1} />
      </FormGroup>
      <Button type="submit" variant="primary" disabled={pending}>Set password</Button>
    </Box>
  )
}
