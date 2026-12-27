# Skinwalker

A personal AI assistant for Windows. The main agent, Ellen, lives on your PC and can only run commands you have approved. The sub-agents she starts write and run code in a [walled-off sandbox](sandbox/README.md), with your graphics card but without your files.

| Folder | What it is |
| --- | --- |
| [app](app/README.md) | Ellen herself: a Windows app with chat, memory, the approved command list and her 3D body |
| [character-renderer](character-renderer/README.md) | Draws and animates a character |
| [sandbox](sandbox/README.md) | Where sub-agents will run. Not connected yet, and Ellen doesn't need it |
