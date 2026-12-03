import React, { useEffect, useState } from 'react'
import { ApiClient } from 'adminjs'
import { Box, H4, Loader, MessageBox, Table, TableBody, TableCell, TableHead, TableRow, Text } from '@adminjs/design-system'

const api = new ApiClient()
const headings = ['Player', 'Place', 'Score', 'Kills', 'Deaths', 'Penalties', 'Elo before', 'Elo after', 'Forfeited']

export default function RankedMatchDetails({ record, resource }) {
  const [results, setResults] = useState(null)
  const [error, setError] = useState(false)
  const { modeId, settledAt } = record.params

  useEffect(() => {
    let active = true
    setResults(null)
    setError(false)
    api.recordAction({ resourceId: resource.id, recordId: record.id, actionName: 'show' })
      .then(({ data }) => { if (active) setResults(data.results) })
      .catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [resource.id, record.id])

  return (
    <Box variant="white">
      <H4>{modeId === 'Hitman' ? 'Hitman' : 'Last Man Standing'}</H4>
      <Text>{new Date(settledAt).toLocaleString()}</Text>
      {error && <MessageBox message="Could not load match results." variant="danger" />}
      {!error && !results && <Loader />}
      {results?.length === 0 && <Text>No player results are available.</Text>}
      {results?.length > 0 && (
        <Box style={{ overflowX: 'auto' }}>
          <Table>
            <TableHead>
              <TableRow>{headings.map((heading) => <TableCell key={heading}>{heading}</TableCell>)}</TableRow>
            </TableHead>
            <TableBody>
              {results.map((row) => (
                <TableRow key={row.accountId}>
                  {[row.player.username, row.placement, row.score, row.kills, row.deaths, row.penalties,
                    row.eloBefore, row.eloAfter, row.forfeited ? 'Yes' : 'No']
                    .map((value, index) => <TableCell key={headings[index]}>{value}</TableCell>)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}
    </Box>
  )
}
