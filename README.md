# Gilderr

Juego musical para 1 a 12 personas en una pantalla. Cada jugador responde por
turnos y gana un punto por cada acierto de canción, artista o grupo y año.
Las respuestas se revelan después de que todos hayan contestado o pasado.
El marcador dura lo que dura la partida en la pestaña.

## Partidas

- **Spotify Premium** usa la cuenta que conecte el anfitrión. Puedes elegir
  una playlist guardada en el servidor o abrir un TSV con un enlace de
  Spotify en la cuarta columna. La lista aporta las respuestas de la partida.
  **Crear playlist con IA** genera hasta ocho canciones, busca los enlaces
  en Spotify y guarda la lista para usarla en otras partidas.
- **Clásicos de prueba** incluye cinco melodías sintetizadas en el navegador.
  Los años corresponden a la composición de *Para Elisa*, *Pequeña serenata
  nocturna* y *En la gruta del rey de la montaña* o al estreno de la Quinta y
  la Novena de Beethoven.
- **Mis archivos de audio** permite seleccionar un TSV y los archivos de
  sonido. Ambos se leen en el navegador. Si una grabación supera los 30
  segundos, se elige un fragmento aleatorio.

La [plantilla TSV](public/playlist-ejemplo.tsv) usa columnas separadas por
tabuladores. La quinta columna vincula cada pista con el nombre exacto de
su archivo. Los TSV antiguos con una URL en la cuarta columna pueden usar
archivos llamados `Artista - Canción.mp3` (también se admiten otras
extensiones compatibles con el navegador). El año válido para puntuar es
el que indica la lista. Las listas antiguas que dan un año para la letra y
otro para la música admiten ambas respuestas. Las pistas sin un archivo
asociado se omiten.

## Desarrollo

Con Node.js 18 o posterior:

```sh
npm ci
npm start
```

Abre `http://127.0.0.1:3000`. Para probar Spotify en local, configura
`SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `SPOTIFY_REDIRECT_URI`
y `SESSION_SECRET` en `.env`. Registra la URL de callback exacta en la
app de Spotify. Para desarrollo local, puede ser
`http://127.0.0.1:3000/callback`.

## Despliegue

Nginx sirve `public/` en `https://gilderr.nementium.ai` y requiere un
único usuario con contraseña. Las rutas de Spotify y `/callback` pasan
al servicio Node en loopback. Su configuración y el directorio
`playlists/` quedan fuera de la raíz web.

La generación prueba primero Ollama. Los valores predeterminados son
`OLLAMA_URL=http://127.0.0.1:11434` y `OLLAMA_MODEL=gemma4:12b-it-q4_K_M`.
Si falla la generación local o no se encuentra ninguna canción, se usa
`OPENAI_MODEL=gpt-6.1-terra` mediante la API de OpenAI cuando el servicio
tiene configurada la variable `OPENAI_API_KEY`. A OpenAI solo se envía la
descripción de la playlist y las instrucciones de generación.
