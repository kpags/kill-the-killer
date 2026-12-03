import AdminJS, { BaseProperty, BaseRecord, BaseResource, ComponentLoader, NotFoundError, ValidationError } from 'adminjs'
import { fileURLToPath } from 'node:url'
import { hashPassword, normalizeEmail, validPassword, validUsername } from '../backend/security.js'

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const disabled = { isAccessible: false, isVisible: false }
const noCreationOrDeletion = { new: disabled, delete: disabled, bulkDelete: disabled }
const playerFields = { id: 'string', username: 'string', email: 'string', elo: 'number', createdAt: 'datetime' }
const matchFields = { id: 'string', modeId: 'string', settledAt: 'datetime' }

class PrismaResource extends BaseResource {
  constructor(id, delegate, fields, filterFields, fallbackSort) {
    super()
    this.resourceId = id
    this.delegate = delegate
    this.fields = Object.entries(fields).map(([path, type], position) =>
      new BaseProperty({ path, type, isId: path === 'id', position }))
    this.filterFields = filterFields
    this.fallbackSort = fallbackSort
  }

  id() { return this.resourceId }
  databaseName() { return 'Game' }
  properties() { return this.fields }
  property(path) { return this.fields.find((field) => field.path() === path) ?? null }

  where(filter) {
    return Object.fromEntries(this.filterFields.flatMap((field) => {
      const value = filter?.get(field)?.value
      return typeof value === 'string' && value.length > 0
        ? [[field, { contains: value.slice(0, 254), mode: 'insensitive' }]]
        : []
    }))
  }

  count(filter) {
    return this.delegate.count({ where: this.where(filter) })
  }

  async find(filter, { sort, limit = 10, offset = 0 } = {}) {
    const field = this.property(sort?.sortBy) ? sort.sortBy : this.fallbackSort
    const orderBy = [{ [field]: sort?.direction === 'asc' ? 'asc' : 'desc' }]
    if (field !== 'id') orderBy.push({ id: 'asc' })
    const rows = await this.delegate.findMany({
      where: this.where(filter),
      orderBy,
      take: Math.max(1, Math.min(500, Math.trunc(Number(limit)) || 10)),
      skip: Math.max(0, Math.min(2_147_483_647, Math.trunc(Number(offset)) || 0)),
    })
    return rows.map((row) => new BaseRecord(row, this))
  }

  async findOne(id) {
    if (typeof id !== 'string' || !uuid.test(id)) return null
    const row = await this.delegate.findUnique({ where: { id } })
    return row ? new BaseRecord(row, this) : null
  }
}

class PlayersResource extends PrismaResource {
  async update(id, { username, email }) {
    const data = { username, email: normalizeEmail(email) }
    const errors = {}
    if (!validUsername(data.username)) errors.username = { message: 'Use 1–20 letters, digits, or symbols without spaces.' }
    if (!data.email) errors.email = { message: 'Enter a valid email address.' }
    if (Object.keys(errors).length) throw new ValidationError(errors)
    try {
      return await this.delegate.update({ where: { id }, data })
    } catch (error) {
      if (error.code === 'P2002') {
        const index = error.meta?.driverAdapterError?.cause?.constraint?.index
        const message = 'That username or email is already in use.'
        const fields = index === 'users_email_unique' ? { email: { message } } : { username: { message } }
        throw new ValidationError(fields, { message })
      }
      if (error.code === 'P2025') throw new NotFoundError('This player no longer exists.')
      throw error
    }
  }
}

function profileFieldsOnly(request) {
  if (request.method === 'post') {
    const { username, email } = request.payload ?? {}
    request.payload = { username: typeof username === 'string' ? username : '',
      email: typeof email === 'string' ? email : '' }
  }
  return request
}

export function createDashboard(prisma) {
  const componentLoader = new ComponentLoader()
  const passwordForm = componentLoader.add('SetPlayerPassword',
    fileURLToPath(new URL('./components/SetPlayerPassword.jsx', import.meta.url)))
  const matchDetails = componentLoader.add('RankedMatchDetails',
    fileURLToPath(new URL('./components/RankedMatchDetails.jsx', import.meta.url)))
  let settingPassword = false
  return new AdminJS({
    componentLoader,
    rootPath: '/admin',
    branding: { companyName: 'Kill the Killer', logo: false, withMadeWithLove: false },
    locale: { language: 'en', translations: { en: { resources: {
      players: { labels: { players: 'Players' }, actions: { setPassword: 'Set password' } },
      'ranked-matches': { labels: { 'ranked-matches': 'Ranked Matches' } },
    } } } },
    resources: [{
      resource: new PlayersResource('players', prisma.player, playerFields, ['username', 'email'], 'createdAt'),
      options: {
        navigation: { icon: 'Users' },
        listProperties: ['username', 'email', 'elo', 'createdAt'],
        showProperties: Object.keys(playerFields),
        filterProperties: ['username', 'email'],
        editProperties: ['username', 'email'],
        sort: { sortBy: 'createdAt', direction: 'desc' },
        properties: { username: { isTitle: true } },
        actions: {
          ...noCreationOrDeletion,
          edit: { before: profileFieldsOnly },
          setPassword: {
            actionType: 'record',
            icon: 'Lock',
            component: passwordForm,
            async handler(request, _response, { currentAdmin, record }) {
              const result = { record: record.toJSON(currentAdmin) }
              if (request.method !== 'post') return result
              const { password, confirmPassword } = request.payload ?? {}
              if (!validPassword(password)) return { ...result, error: 'Use 8–128 letters, digits, or symbols without spaces.' }
              if (password !== confirmPassword) return { ...result, error: 'The passwords do not match.' }
              if (settingPassword) return { ...result, error: 'Another password change is in progress. Try again shortly.' }
              settingPassword = true
              try {
                const hash = await hashPassword(password)
                const [{ updated }] = await prisma.$queryRaw`
                  SELECT ktk_admin.set_player_password(${record.id()}::uuid, ${hash}) AS updated
                `
                return updated
                  ? { ...result, saved: true }
                  : { ...result, error: 'This player no longer exists.' }
              } finally {
                settingPassword = false
              }
            },
          },
        },
      },
    }, {
      resource: new PrismaResource('ranked-matches', prisma.rankedMatch, matchFields, ['modeId'], 'settledAt'),
      options: {
        navigation: { icon: 'Award' },
        listProperties: Object.keys(matchFields),
        filterProperties: ['modeId'],
        sort: { sortBy: 'settledAt', direction: 'desc' },
        actions: {
          ...noCreationOrDeletion,
          edit: disabled,
          show: {
            component: matchDetails,
            async after(response, _request, { record }) {
              const results = await prisma.rankedMatchPlayer.findMany({
                where: { matchId: record.id() },
                orderBy: [{ placement: 'asc' }, { accountId: 'asc' }],
                select: {
                  accountId: true, placement: true, score: true, kills: true, deaths: true, penalties: true,
                  forfeited: true, eloBefore: true, eloAfter: true, player: { select: { username: true } },
                },
              })
              return { ...response, results }
            },
          },
        },
      },
    }],
  })
}
