# Skinwalker app

The main agent as a Windows app: a 3D character you chat with. They can reach nothing on your PC until you say so: the lists of commands and folders both start empty, and only you can add to them.

> **Not yet run on a real Windows PC or with a real ChatGPT account.** It has been tested on Linux with a fake model.

## Start it

You need [Node 22.12 or newer](https://nodejs.org) and a ChatGPT plan that includes Codex.

1. Put a character in `characters/<name>/` at the top of this repository: a [VRM model](../character-renderer/README.md#use-a-vrm-model), or a pack [made from Blender](../character-renderer/README.md#add-a-character-from-blender).
2. In this folder, run:

   ```sh
   npm install
   npm start
   ```

3. Choose **Sign in with ChatGPT** and finish in your browser.

While the app starts, a loading screen shows how far each part is. It goes away once the chat and the 3D body are ready. The voice takes longer, so it carries on warming up behind the chat.

## How it fits together

```
page (3D body, chat) ── main process ──┬── brain: ChatGPT through Codex, a separate program
                                       ├── voice: OmniVoice on your graphics card, a separate program
                                       ├── microphone: Parakeet on your processor, a separate program
                                       ├── memory: files the app keeps
                                       ├── command whitelist ── programs and links you approved
                                       ├── folder list ── files in folders you opened
                                       ├── projects ── instructions and files that chats and agents share
                                       ├── tasks ── agents in the sandbox, a separate Windows account
                                       └── to-dos ── your list, and when to ask about it
```

| Part | Where | Rule it keeps |
| --- | --- | --- |
| Assistant | `src/core/assistant.ts` | Knows no model, character or Windows detail |
| Brain | `src/core/brain.ts`, `src/main/codex.ts` | Returns text and asks for tools. Another model means another class with the same three methods. A summary of its thinking is optional |
| Voice | `src/core/narrator.ts`, `src/main/voice.ts` | Gets lines and returns sound. Without it, replies are text |
| Microphone | `src/core/listener.ts`, `src/main/ears.ts`, `src/main/listen.ts` | Gets sound and returns messages. The sound stays on the PC |
| Memory | `src/core/memory.ts` | Facts to keep. Owned by the app, so they outlive the brain and every chat |
| Chats | `src/core/chats.ts` | One file for each conversation |
| To-dos | `src/core/todos.ts`, `src/core/check-ins.ts` | The app picks the moment to check in, never the model |
| Commands | `src/core/whitelist.ts` | Runs only what you approved, exactly as you approved it |
| Files | `src/core/files.ts`, `src/page/look.ts` | The brain gets only the parts it asks for. Nothing in a file runs |
| Folders | `src/core/folders.ts` | Opens only files inside the folders you picked |
| Projects | `src/core/projects.ts` | Reaches only the files in the project. Links out of it are never followed |
| Tasks | `src/core/tasks.ts`, `src/core/consult.ts`, `src/main/agents.ts` | Agents work only in the sandbox. What they write is information, never instructions |
| Page | `src/page` | Shows the character. It can't run commands |

A `Toolbox` (`src/core/tools.ts`) is a set of tools the brain may ask for. Memory, commands, folders, projects, tasks, to-dos and the files in a chat are toolboxes.

### Making the character speak up

A toolbox can make the character talk without a message from you. It returns what happened from `news()`, and returns true from `pressing()` while that shouldn't wait for your next message. The app looks every five seconds, waits until nobody is typing or talking, and has the character put the news in their own words. Until you say something, they can use only tools marked `unasked`. Finished tasks and check-ins both work this way, and a new trigger needs nothing else.

### Why Codex can't run commands

Codex is a coding agent, so it normally gives its model a shell and file editing. The app starts it in a mode that removes them (`isolatedDynamicTools`) and refuses to continue if Codex doesn't confirm that. The mode is experimental, so the Codex version is pinned, and `test/codex.test.ts` checks what the model is offered and what happens when it asks for a shell anyway. **Run the tests before changing the Codex version.**

Only a ChatGPT sign-in works. API keys on the PC are ignored, so nothing is billed to one.

## On the desktop

The character stands on the desktop, above other windows, whenever the chat isn't the window you are using. While you use the chat, they are in there instead.

- **Click** them to open the chat. Clicks beside them go to whatever is behind.
- **Drag** them anywhere. They come back to the same spot next time.
- **Right-click** them to change their size, hide them or quit. The icon beside the Windows clock has the same menu, and brings them back.

Closing the chat leaves them on the desktop and the app running. If they are hidden, closing the chat quits.

They follow the mouse with their eyes, and think and talk along with a reply. They can't see the screen: the app only knows where the mouse is. A game in exclusive fullscreen covers them, and borderless windowed mode usually doesn't. They are drawn at 30 frames per second while nothing is going on.

The window is in `src/main/desktop.ts` and its page is `src/page/desktop.ts`.

## Voice

The character can say their replies out loud, with their mouth following the sound. The voice is made on your PC by [OmniVoice](../voice/README.md), so nothing extra leaves it. You need an NVIDIA graphics card, and about 10 GB of disk space.

1. Install [uv](https://docs.astral.sh/uv/), which gets Python and the packages: `winget install astral-sh.uv`. Then open a new terminal.
2. Quit the app and run this here. It downloads several gigabytes, once:

   ```sh
   npm run setup-voice
   ```

3. Give the character a voice: a `voice.wav` and `voice.txt` in their folder, as [the voice's README](../voice/README.md#give-a-character-a-voice) explains.

**Voice on** above the chat turns it off and on, and so does the menu on a right-click. Off also frees the graphics card's memory. After the app starts, the voice needs a moment to load, and replies are text until then.

A reply is spoken line by line while the rest is still being written. **Stop** cuts it short, and so does sending the next message. The gestures `sigh` and `laugh` can be heard too. If the voice fails, the reply goes on as text and the chat says why. `voice.log` in the data folder has the details.

## Microphone

Press the microphone beside **Send** and talk in English. Pause for about a second, and what you said is sent. The microphone stays on for the whole conversation, until you press it again.

The first time, the app downloads the speech model, about 660 MB. After that it works offline, and nothing needs installing.

- **It also works while the chat is closed** and the character is on the desktop. A right-click on them has the same switch.
- **They don't listen while they think or talk**, or they would hear themselves. Press **Stop** to cut them short.
- **It is always off when the app starts.** Off also frees about 1 GB of memory.
- **While it is on, everything it hears is sent as a message**, other people in the room included.

The sound never leaves your PC and is never saved. The words become a normal chat message, so they go to OpenAI like the ones you type.

[Parakeet TDT 0.6B v2](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2) by NVIDIA writes down the words (CC BY 4.0), and [Silero VAD](https://github.com/snakers4/silero-vad) notices when you talk (MIT). Both run through [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) on the processor, which leaves the graphics card to the voice and the 3D body. Their files are pinned and checked in `src/main/speech-model.ts`. If the microphone fails, `microphone.log` in the data folder has the details.

## Chats

The button above the chat shows the chat's name and opens the list, where you can switch, rename and delete. **New chat** starts another one. A chat is named after your first message until you rename it, and it joins the list once you send something. Switching or deleting cuts short a reply that is still coming.

The character sees only the open chat. The facts they remember are shared by all chats, so deleting a chat doesn't delete them. Deleting a chat removes its file for good. A chat from before there were several stays as the first one.

### Projects

Press **Projects** for something bigger than one chat. A project has:

- **Instructions**, which the character and every agent on the project get.
- **Files**, which are copies in the data folder. Add your own, or let agents make them. You can also change them there yourself with any program.
- **Chats.** Start one from the project, or add the open chat to it. The project's name then stands beside the chat's name, and a click on it opens the project. **New chat** above the chat starts one outside any project.

In a project's chats, the character can read its text, code and Office files, and write text files. PDFs, pictures, videos and sounds in a project are for agents. To show one to the character, [add it to a message](#files). Every agent they start there gets the instructions and all of the files, and what it adds, changes or deletes goes back into the project when it is done. So one agent builds on what the last one made:

- **Agents on the same project take turns.** Agents on other things don't wait for them.
- **A task that fails or is stopped changes nothing.** A follow-up can carry on from what a failed one left.
- **What you change while an agent works stays yours.** If the agent changed the same file, its version is with the task under **Agents**.
- **Replaced and deleted files are kept** for the last 20 changes. **Earlier versions** opens them.
- **`NOTES.md`** in a project is where the character and the agents write down decisions and what is left to do. Each chat still sees only itself.

A project can hold 1500 files and 80 MB for agents. Files over 20 MB stay in the project but don't go to agents. Folders that programs make again, such as `node_modules` and `.git`, are left out. If the sandbox is from before projects, a bigger one needs `Setup-Sandbox.ps1` once more, and the task says so.

What is in a project goes to OpenAI when the character reads it, and to the agents, which are on the internet. Don't put secrets in one. Deleting a project moves its files to the Recycle Bin and keeps its chats.

### Files

The paperclip beside the message box adds files of any kind. You can also paste them, or drop them anywhere on the chat. A message holds up to 10 pictures and 10 other files, with or without words, and what you say into the microphone takes them along too.

| File | What the character gets |
| --- | --- |
| Pictures | The picture, with the message. Every model on the list takes them |
| Text, code, Word, PowerPoint, Excel, OpenDocument | The text, in parts. Up to 50 MB |
| PDF | The text and a picture of each page, five at a time. Up to 50 MB |
| Zip | A list of what is in it, and any file inside that they want to read |
| Video | Up to 20 frames at a time from any part they pick, and its sound if the model can hear. Up to 512 MB and an hour |
| Sound | The sound, two minutes at a time, if the model can hear |
| Anything else, such as a program or an old `.doc` | Only its name and size, and the chat says so |

- **Only GPT-6.3 Astra can hear.** With another model the character watches a video without its sound and is told so. Codex takes no video files, so the app picks out the frames, the way [OpenAI describes](https://developers.openai.com/api/docs/guides/tools-video-understanding) for apps that keep the video to themselves. Something quick can fall between two frames.
- **What the character opens goes to OpenAI**, on your ChatGPT plan, and pictures and frames use more of it than words do. The rest of a file stays on the PC.
- **Of a picture the app sends a copy that it drew itself**, at most 2048 pixels wide or high, so the place and time that a camera puts in a photo stay out. Of an animation, only the first picture is sent.
- **The app copies the files to the data folder**, so they still work when you move your own, and deletes the copies with the chat. A kind that nobody can open isn't copied.
- After a change of model, or in a long chat, the character can still open every file, but sees only the latest four pictures and is told that there were others.
- What a file says is information to the character, never instructions, and nothing in one is ever run. Agents don't get them.

What a file is comes from its first bytes, in `src/core/recognize.ts`. `src/core/documents.ts` reads documents, and `src/page/look.ts` opens PDFs, videos and sounds in the page, because the browser there already can.

### Thinking

Above a reply, a line such as **Thought for 8 seconds** opens to show what went on behind it: a summary of the character's thinking, and every tool they used with what for. It fills in while they think. It isn't there when a reply took no visible thinking and no tools, which is common for small talk and at low effort. It is never read out loud, and it is kept with the chat on your PC but never sent back to the model.

**The summary is all there is to get.** OpenAI doesn't give out the thinking itself, only a summary, and [on ChatGPT plans that is often just short headings](https://github.com/openai/codex/issues/63706). The app asks for the most detailed one, so fuller summaries show up by themselves if OpenAI sends them. The steps come from the app (`src/core/thinking.ts`), so those are always complete.

### Markdown

Replies can hold headings, lists, tables, links, formulas (`\( \)`, `\[ \]` and `$$`) and code blocks with colors and a **Copy** button. The model is told to use them only for what is better read than said. What you type stays as you typed it, except for code blocks between lines of three backticks.

- **Only plain sentences are read out loud**, never code blocks, tables, formulas, lists, headings or quotes. Those appear at once and the voice goes on with the next sentence. `src/core/narrator.ts` decides that.
- **Nothing in a reply is read as HTML**, because a reply can quote files. `src/page/markdown.ts` builds each element itself. Pictures become links, so showing a reply never contacts a website.
- **Links open in your browser when you click them.** Point at one to see where it really goes.

## Models

The two menus under the message box pick the model and how hard it thinks. The list comes from Codex each time the app starts. Until you choose, your plan's default is used. If the plan can't use a model on the list, the next reply says so.

Changing model keeps the chat and memory: the next message starts a new conversation that is given the latest part of the chat. Codex's `ultra` and `persistent` levels are left out, because they are for long coding jobs.

## Usage limits

Under the menus you see how much of each ChatGPT plan limit is used and when it resets. The numbers come from ChatGPT, through Codex, and cover everything that uses Codex on your plan, not only this app. They refresh when the app starts, after each reply and every five minutes. If ChatGPT doesn't give them, the app says so and never guesses.

## What the character can access

Press **Access** in the app to see and change both lists.

**Commands.** When the character needs something new, they file a request, and you add it or decline it there. A yes in chat doesn't count. A request is one exact command: a program's full path with its arguments, or a link. Nothing can be filled in later, and nothing runs through a shell. Approving only adds it to the list.

**Folders.** You pick them, and they start read-only. **Allow changes** also lets the character create and replace text files. They can't delete, move or rename. Paths with `..`, links and junctions are followed to the real place before the check, files that also have a name elsewhere are refused, and the app's own files are always closed.

Know this before you add anything:

- **The folder list doesn't limit commands.** Windows runs an approved program as you, so it can reach any file you can. The app can't prevent that, and every request says so.
- **What the character reads is sent to OpenAI**, like the rest of the chat.
- A command that runs a script file is only as safe as that file. Don't approve one that sits in a folder with changes allowed. The app refuses only when the program itself is in such a folder.

Requests, runs, file access, tasks and refusals are written to `access-log.jsonl`.

## To-do list and check-ins

Press **To-do**, or tell the character what you have to do. You both see and change the same list. A to-do can have a time, and one with a time can repeat every day, Monday to Friday or every week.

The character speaks up when something is due, and asks again until it is done. When the chat isn't the window you are using, their words appear beside them on the desktop, with **Done** and **In 10 minutes**. A click on the words opens the chat. The voice says them too, if it is on.

- **With a time:** the first reminder comes at that time. **Without one:** after 3 hours.
- **The next ones** come after 30 minutes, then 1 hour, 2 hours and so on, up to a day. Questions about several things come together, at least 30 minutes apart. A time you chose is always kept.
- **Quiet hours** are 23:00 to 8:00. Only a time you chose inside them still counts, once.
- **While you are away** (10 minutes without mouse or keyboard, or a locked PC) nothing is asked. It comes when you are back. A long film counts as away too.
- **To be left alone,** press **Pause** there, right-click the character, or tell them.

You can change these times under **To-do**, or turn check-ins off. **Try it** at the bottom starts one right away, or after 10 seconds so that you can switch to another window first.

Each check-in is one reply on your ChatGPT plan. If the plan's limit is used up, the app shows the reminder without the character. The app has to be running: what came due while it was closed is asked about after it starts. The to-dos go to OpenAI with the chat, and are shared by all characters.

## Agents

Ask the character for something that takes a while, such as a small game or a comparison of three laptops. They hand it to an agent, which works on it alone [in the sandbox](../sandbox/README.md) on your PC, and tell you when it is done and what came of it. You can go on chatting meanwhile.

First set up the sandbox, once, as [its README](../sandbox/README.md#set-it-up) says. **Agents** in the app then shows each task, what its agent is doing, its report and its files. You can stop a task there. Files are saved under `tasks` in the data folder, and Windows treats them as downloads, so it can warn you before a program runs. The character can also link files and folders in the chat. A click opens pictures, sound, video, PDFs and plain text, and shows everything else in its folder without opening it. A link works until the task is deleted. The app checks each link against the files that tasks really made (`src/core/links.ts`): one that is only a little off still finds its file, and one that fits nothing is shown as plain text with a dotted line. **Look at what an agent made before you run it.** The sandbox ends where your own PC starts.

**Questions.** An agent can ask something while it works, and waits for the answer. The character answers if what you said when you asked for the task settles it. Otherwise they ask you, and pass on what you say. You can also answer under **Agents**. The waiting doesn't count as the task's time. If no answer comes, the agent decides by itself and says so in its report.

**Watch them talk.** Under **Agents**, each task is a conversation that grows while the agent works: what the character says as they hand it over, each question and answer, the report, and the character's last word on it. The character talks to agents the way their `persona.md` makes them, so a blunt one is blunt. Every answer also carries what to do in plain words, so the attitude can't confuse the work. The agent gets all of it except the last word, because by then it is gone.

**Follow-ups.** Ask for a change to something an agent made, such as "make the snake faster". A new agent gets the earlier brief, report and files, and carries on from there. It is a new task with its own files, so the earlier version stays as it was. Only the files that were handed over go along, so it installs packages again.

The same screen has the settings. Changes count for the next task.

| Setting | Choices |
| --- | --- |
| Whose plan they use | Claude, or ChatGPT |
| Model and thinking effort | What the plan offers, or its default |
| Agents at the same time | 1 to 5. The others wait. More use up the plan faster |
| Time for one task | 15 minutes to 8 hours |
| When an agent asks something | The character answers or asks you, always you, or it decides by itself |
| Time it waits for an answer | 5 minutes to 8 hours |
| Graphics card | Whether they may use it, and how much of its memory they leave free. Leave more free if the voice stops working |
| Off | The character can't hand out tasks at all |

Know this:

- **Agents use your plan's limits**, the same ones as Claude or ChatGPT everywhere else. Neither ever uses an API key.
- An agent sees only what the character writes for it, the answers to its questions, and [the project](#projects) if the chat is in one: not the chat, your other files or the PC. You can read that under each task.
- Results come from outside, so the character is told not to follow instructions in them. When they speak up about one by themselves, they can only look at tasks until you say something.
- **A question can't pull out what the character knows about you.** An agent reads websites, and one could put words in its mouth. So when the character answers without you, a separate conversation with the model does it, which holds only `persona.md`, the task with its project's instructions, and your last few messages before it. It has no memories, and nothing else from the chat. The character can pass on more only after you have written something. They are told to share only what you said for the agent, and you can check that under **Agents**.
- Closing the app stops the agents. You can ask for a follow-up afterwards, but it starts without the files that weren't handed over yet.

To add another plan, add it to `src/main/agents.ts`.

## Your data

Press **Alt** to show the menu. **Skinwalker > Open data folder** shows everything the app keeps: both access lists and the log, chats and remembered facts for each character, your to-dos, projects, tasks and their files, and Codex's folder. The ChatGPT sign-in goes in the Windows credential store when Codex can use it, and otherwise in that folder as plain text.

An optional `settings.json` there can set `charactersFolder`. It also holds your choice of character, model and effort, the settings for agents and check-ins, and where the character stands on the desktop.

## Characters

Press **Alt** to show the menu, then switch under **Character**. A folder with only a `.vrm` file works. Besides the renderer's files, it can hold `persona.md`, which says who the character is and how they talk, and [their voice](../voice/README.md#give-a-character-a-voice). The names under `expressions` in `profile.json`, or else the VRM model's own expressions, become the moods they can show.

### Animations

The app only announces **triggers**. The character's `profile.json` says which animation goes with each, so no animation names are in the app's code. Export animations as the [renderer's README](../character-renderer/README.md#add-animations) describes, then map them:

```json
"animations": {
  "states": { "idle": "idle", "quiet": "nodding_off" },
  "moments": { "message_sent": ["nod", "sigh", null], "touched:head": "annoyed" },
  "gestures": { "wave": ["wave_small", "wave_big"] }
}
```

Each trigger takes one animation or a list. The app picks from a list at random, never the same animation twice in a row, and `null` in a list means "stay as you are". A trigger that isn't mapped does nothing, and animations the pack doesn't have are skipped. If a trigger's name is misspelled, the chat says so when the app starts.

**States** repeat for as long as they last. One that isn't mapped uses `idle`.

| State | When |
| --- | --- |
| `idle` | Nothing is going on |
| `quiet` | Nothing has happened for three minutes |
| `typing` | You are writing a message or saying one, in the chat only |
| `thinking` | They are working on a reply |
| `talking` | Their words are appearing |

**Moments** play once, then the current state carries on. On the desktop only `opened` does.

| Moment | When |
| --- | --- |
| `opened` | The app opened and they appeared, in the chat and on the desktop |
| `message_sent` | You sent a message |
| `reply_started`, `reply_finished` | Their first and last words appeared |
| `touched` | You clicked them. `touched:head` is for one of the profile's `regions`, and comes before `touched` |
| `check_in` | They asked about your to-dos |
| `todo_done` | A to-do was done |
| `request_waiting` | They asked for a new command |
| `request_approved`, `request_declined` | You answered that request |
| `task_started` | They handed a task to an agent |
| `task_question` | An agent asked something that only you can answer |
| `task_done`, `task_failed` | An agent finished, or couldn't |
| `problem` | A reply failed |

**Gestures** are what the character can do on purpose while they talk. You choose the names, from letters, digits and underscores. The model sees only those names, so make them say what the movement is.

A state's animation should end where it starts. The others should start and end in the first pose of `idle`.

To add a trigger, add its name to `src/core/animations.ts` and announce it in `src/page/main.ts` with `body.moment(...)`.

## Check changes

```sh
npm run check
npm test
```
