# Remote Server

A Flask-based web server that runs inside Minecraft via Minescript, letting you control the game from any browser on your network.

## Usage

Run `\remoteServer\server` to start the server. Once started, visit the URL printed in chat to open the control panel.

## config.json

| Field | Description |
|---|---|
| `port` | Port the web server listens on. Default: `5000`. Visit `http://localhost:<port>` in your browser. |
| `ntfy_url` | [ntfy.sh](https://ntfy.sh) topic URL for push alerts when a script error or crash occurs. Set to `""` to disable alerts. |
| `predefined_jobs` | List of quick-launch buttons shown in the UI. Each entry needs a `name` (button label) and a `command` (passed to `minescript.execute()`). Prefix Minescript commands with `\`. |

### Example predefined job

```json
{"name": "My Script", "command": "\\myscript"}
```
