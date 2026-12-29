# Skinwalker

A personal AI assistant for Windows. The main agent, Ellen, lives on your PC as an app you talk to. She can only run commands you approve and open folders you choose, and both lists start empty. Sub-agents, which come later, will write and run code in a [walled-off sandbox](sandbox/README.md), with your graphics card but without your files.

| Folder | What it is |
| --- | --- |
| [app](app/README.md) | Ellen herself: a Windows app with chat, a microphone, memory and her 3D body |
| [character-renderer](character-renderer/README.md) | Draws and animates a character |
| [voice](voice/README.md) | Lets a character speak. Optional |
| [sandbox](sandbox/README.md) | Where sub-agents will run. Not connected yet, and Ellen doesn't need it |
