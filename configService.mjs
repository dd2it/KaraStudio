import { isSameOrigin } from './requestOrigin.mjs'
import express from 'express'
import { promises as fs } from 'node:fs'
import { resolve } from 'node:path'
import { normalizePublicOrigin } from './src/publicKaraokeUrl.mjs'
import { validClientId } from './src/spotifyAuth.mjs'

const spotifyClientId = value => validClientId(value) ? value : ''

const validMqttUrl = value => /^mqtts?:\/\/[^\s/?#@]+$/i.test(value) // no user:password@ : use the dedicated fields

const ENV_PATH = resolve(process.cwd(), '.env')

export async function readEnvFile() {
  try {
    const raw = await fs.readFile(ENV_PATH, 'utf-8')
    return raw
  } catch (error) {
    if (error.code === 'ENOENT') return ''
    throw error
  }
}

export function parseEnv(raw) {
  const vars = {}
  const lines = raw.split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eqIdx = trimmed.indexOf('=')
    if (eqIdx === -1) continue
    const key = trimmed.slice(0, eqIdx).trim()
    let val = trimmed.slice(eqIdx + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    vars[key] = val
  }
  return vars
}

export async function updateEnvFile(newEntries) {
  let raw = await readEnvFile()
  let lines = raw ? raw.split(/\r?\n/) : []

  for (const [key, value] of Object.entries(newEntries)) {
    if (value !== undefined && /\p{Cc}/u.test(String(value).trim())) throw Object.assign(new Error(`Valeur invalide pour ${key}.`), { status: 400 })
  }
  for (const [key, value] of Object.entries(newEntries)) {
    if (value === undefined) continue
    const cleanVal = String(value).trim()
    const prefix = `${key}=`
    let found = false
    lines = lines.map(line => {
      const trimmed = line.trim()
      if (trimmed.startsWith(prefix) || trimmed.startsWith(`#${prefix}`) || trimmed.startsWith(`# ${prefix}`)) {
        found = true
        return cleanVal ? `${key}=${cleanVal}` : `#${key}=`
      }
      return line
    })

    if (!found && cleanVal) {
      lines.push(`${key}=${cleanVal}`)
    }

    if (cleanVal) {
      process.env[key] = cleanVal
    } else {
      delete process.env[key]
    }
  }

  const updatedRaw = lines.join('\n') + (lines.length > 0 && !lines[lines.length - 1].endsWith('\n') ? '\n' : '')
  await fs.writeFile(ENV_PATH, updatedRaw, 'utf-8')
  return parseEnv(updatedRaw)
}

export function registerConfigApi(app) {
  const sameOrigin = (request, response, next) => {
    const origin = request.get('origin')
    if (!isSameOrigin(request)) {
      response.status(403).json({ error: 'Origine non autorisée.' })
      return
    }
    next()
  }

  app.get('/api/config', sameOrigin, async (_req, res) => {
    try {
      const raw = await readEnvFile()
      const envVars = parseEnv(raw)
      res.json({
        hassUrl: envVars.HASS_URL || process.env.HASS_URL || '',
        hasHassToken: Boolean(envVars.HASS_TOCKEN || envVars.HASS_TOKEN || process.env.HASS_TOCKEN || process.env.HASS_TOKEN),
        nextcloudUrl: envVars.NEXTCLOUD_URL || process.env.NEXTCLOUD_URL || '',
        nextcloudUser: envVars.NEXTCLOUD_USER || process.env.NEXTCLOUD_USER || '',
        nextcloudFolder: envVars.NEXTCLOUD_FOLDER || process.env.NEXTCLOUD_FOLDER || '',
        hasNextcloudPassword: Boolean(envVars.NEXTCLOUD_APP_PASSWORD || process.env.NEXTCLOUD_APP_PASSWORD),
        mqttUrl: envVars.MQTT_URL || process.env.MQTT_URL || '',
        mqttUser: envVars.MQTT_USER || process.env.MQTT_USER || '',
        mqttTopic: envVars.MQTT_TOPIC || process.env.MQTT_TOPIC || '',
        hasMqttPassword: Boolean(envVars.MQTT_PASSWORD || process.env.MQTT_PASSWORD),
        hasOpenaiApiKey: Boolean(envVars.OPENAI_API_KEY || process.env.OPENAI_API_KEY),
        openaiBaseUrl: envVars.OPENAI_BASE_URL || envVars.LM_STUDIO_URL || process.env.OPENAI_BASE_URL || process.env.LM_STUDIO_URL || '',
        openaiModel: envVars.OPENAI_MODEL || envVars.LM_STUDIO_MODEL || process.env.OPENAI_MODEL || process.env.LM_STUDIO_MODEL || '',
        transcriptionProvider: envVars.TRANSCRIPTION_PROVIDER || process.env.TRANSCRIPTION_PROVIDER || 'local',
        localWhisperModel: envVars.LOCAL_WHISPER_MODEL || process.env.LOCAL_WHISPER_MODEL || 'large-v3',
        aiQcmEvery: envVars.AI_QCM_EVERY || process.env.AI_QCM_EVERY || '4',
        publicOrigin: normalizePublicOrigin(envVars.PUBLIC_ORIGIN || process.env.PUBLIC_ORIGIN || ''),
        spotifyClientId: spotifyClientId(envVars.SPOTIFY_CLIENT_ID || process.env.SPOTIFY_CLIENT_ID || ''),
      })
    } catch (error) {
      res.status(500).json({ error: error.message || 'Impossible de lire la configuration.' })
    }
  })

  app.post('/api/config', sameOrigin, express.json(), async (req, res) => {
    try {
      const {
        hassUrl,
        hassToken,
        nextcloudUrl,
        nextcloudUser,
        nextcloudPassword,
        nextcloudFolder,
        mqttUrl,
        mqttUser,
        mqttPassword,
        mqttTopic,
        openaiApiKey,
        openaiBaseUrl,
        openaiModel,
        transcriptionProvider,
        localWhisperModel,
        aiQcmEvery,
        publicOrigin,
        spotifyClientId: clientId,
      } = req.body || {}

      const updates = {}
      if (hassUrl !== undefined) updates.HASS_URL = hassUrl.trim()
      if (hassToken !== undefined && hassToken !== '') {
        updates.HASS_TOCKEN = hassToken.trim()
      }
      if (nextcloudUrl !== undefined) updates.NEXTCLOUD_URL = String(nextcloudUrl).trim()
      if (nextcloudUser !== undefined) updates.NEXTCLOUD_USER = String(nextcloudUser).trim()
      if (nextcloudFolder !== undefined) updates.NEXTCLOUD_FOLDER = String(nextcloudFolder).trim()
      if (nextcloudPassword !== undefined && nextcloudPassword !== '') updates.NEXTCLOUD_APP_PASSWORD = String(nextcloudPassword).trim()
      if (mqttUrl !== undefined) {
        const value = String(mqttUrl).trim()
        if (value && !validMqttUrl(value)) {
          res.status(400).json({ error: 'Adresse MQTT invalide : utilisez mqtt:// ou mqtts://, par exemple mqtt://192.168.1.10:1883, sans identifiants (champs Utilisateur et Mot de passe).' })
          return
        }
        updates.MQTT_URL = value
      }
      if (mqttUser !== undefined) updates.MQTT_USER = String(mqttUser).trim()
      if (mqttTopic !== undefined) {
        const value = String(mqttTopic).trim().replace(/^\/+|\/+$/g, '')
        if (/[+#\s]/.test(value)) {
          res.status(400).json({ error: 'Préfixe MQTT invalide : ni espace, ni + ou #.' })
          return
        }
        updates.MQTT_TOPIC = value
      }
      if (mqttPassword !== undefined && mqttPassword !== '') updates.MQTT_PASSWORD = String(mqttPassword).trim()
      if (openaiApiKey !== undefined && openaiApiKey !== '') updates.OPENAI_API_KEY = openaiApiKey.trim()
      if (openaiBaseUrl !== undefined) {
        updates.OPENAI_BASE_URL = openaiBaseUrl.trim()
        updates.LM_STUDIO_URL = openaiBaseUrl.trim()
      }
      if (openaiModel !== undefined) {
        updates.OPENAI_MODEL = openaiModel.trim()
        updates.LM_STUDIO_MODEL = openaiModel.trim()
      }
      if (transcriptionProvider !== undefined) updates.TRANSCRIPTION_PROVIDER = transcriptionProvider.trim()
      if (localWhisperModel !== undefined) updates.LOCAL_WHISPER_MODEL = localWhisperModel.trim()
      if (aiQcmEvery !== undefined) updates.AI_QCM_EVERY = String(aiQcmEvery).trim()
      if (publicOrigin !== undefined) {
        const origin = normalizePublicOrigin(publicOrigin)
        if (String(publicOrigin).trim() && !origin) {
          res.status(400).json({ error: 'Adresse publique invalide : utilisez une URL http(s), par exemple https://karaoke.exemple.fr.' })
          return
        }
        updates.PUBLIC_ORIGIN = origin
      }
      if (clientId !== undefined) {
        const value = String(clientId).trim()
        if (value && !validClientId(value)) {
          res.status(400).json({ error: 'Client ID Spotify invalide : 32 caractères hexadécimaux attendus.' })
          return
        }
        updates.SPOTIFY_CLIENT_ID = value
      }

      const result = await updateEnvFile(updates)

      res.json({
        success: true,
        message: 'Configuration mise à jour dans le fichier .env.',
        config: {
          hassUrl: result.HASS_URL || '',
          hasHassToken: Boolean(result.HASS_TOCKEN || result.HASS_TOKEN),
          nextcloudUrl: result.NEXTCLOUD_URL || '',
          nextcloudUser: result.NEXTCLOUD_USER || '',
          nextcloudFolder: result.NEXTCLOUD_FOLDER || '',
          hasNextcloudPassword: Boolean(result.NEXTCLOUD_APP_PASSWORD),
          mqttUrl: result.MQTT_URL || '',
          mqttUser: result.MQTT_USER || '',
          mqttTopic: result.MQTT_TOPIC || '',
          hasMqttPassword: Boolean(result.MQTT_PASSWORD),
          hasOpenaiApiKey: Boolean(result.OPENAI_API_KEY),
          openaiBaseUrl: result.OPENAI_BASE_URL || result.LM_STUDIO_URL || '',
          openaiModel: result.OPENAI_MODEL || result.LM_STUDIO_MODEL || '',
          transcriptionProvider: result.TRANSCRIPTION_PROVIDER || 'local',
          localWhisperModel: result.LOCAL_WHISPER_MODEL || 'large-v3',
          aiQcmEvery: result.AI_QCM_EVERY || '4',
          publicOrigin: normalizePublicOrigin(result.PUBLIC_ORIGIN || ''),
          spotifyClientId: spotifyClientId(result.SPOTIFY_CLIENT_ID || ''),
        }
      })
    } catch (error) {
      res.status(error.status || 500).json({ error: error.message || 'Impossible de sauvegarder la configuration.' })
    }
  })
}
