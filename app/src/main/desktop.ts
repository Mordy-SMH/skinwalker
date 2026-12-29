import { join } from "node:path";
import { app, BrowserWindow, ipcMain, Menu, screen, Tray, type IpcMainEvent, type MenuItemConstructorOptions } from "electron";
import { feetOf, place, readSpot, SIZES, type Area, type Point, type Size, type Spot } from "../core/spot.ts";

/** How often the page hears where the mouse is, in milliseconds. */
const LOOK_EVERY = 33;

interface Options {
  /** The page that shows only the character. */
  url: string;
  name: string;
  /** From settings.json. */
  spot: unknown;
  save(spot: Spot): void;
  openChat(): void;
  hasVoice(): boolean;
  useVoice(on: boolean): void;
  isListening(): boolean;
  useMicrophone(on: boolean): void;
  isPaused(): boolean;
  pauseCheckIns(minutes: number): void;
  /** The user answered a check-in with a button. */
  answer(answer: "done" | "later"): void;
}

/**
 * The character standing on the desktop, in a see-through window above all
 * others. The window takes the mouse only while it is over the character.
 */
export class Desktop {
  private readonly window: BrowserWindow;
  private readonly tray: Tray;
  private spot: Spot;
  private ready = false;
  private inChat = false;

  constructor(private readonly options: Options) {
    this.spot = readSpot(options.spot);
    this.window = new BrowserWindow({
      ...this.bounds(),
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      // Clicking or dragging the character leaves the keyboard with whatever is being used.
      focusable: false,
      title: options.name,
      webPreferences: { preload: join(app.getAppPath(), "dist/preload/desktop.cjs"), autoplayPolicy: "no-user-gesture-required" },
    });
    // The chat has the voice. This page plays it too, but only to move the mouth.
    this.window.webContents.setAudioMuted(true);
    this.window.setIgnoreMouseEvents(true);
    this.tray = new Tray(join(app.getAppPath(), "resources/tray.png"));
    this.tray.setToolTip(options.name);
    this.tray.on("click", options.openChat);

    this.listen("desktop:ready", () => {
      this.ready = true;
      this.update();
    });
    this.listen("desktop:over", (over) => this.window.setIgnoreMouseEvents(over !== true));
    this.listen("desktop:open", options.openChat);
    this.listen("desktop:menu", () => this.popUp());
    this.listen("desktop:answer", (answer) => (answer === "done" || answer === "later") && options.answer(answer));
    this.listen("desktop:drag", (grip) => this.drag(grip as Point));
    this.listen("desktop:drop", () => this.change({ feet: feetOf(this.window.getBounds()) }));

    const follow = setInterval(() => this.reportMouse(), LOOK_EVERY);
    this.window.on("closed", () => clearInterval(follow));
    const stayInReach = () => this.window.isDestroyed() || this.window.setBounds(this.bounds());
    screen.on("display-added", stayInReach);
    screen.on("display-removed", stayInReach);
    screen.on("display-metrics-changed", stayInReach);

    this.update();
    void this.window.loadURL(options.url);
  }

  /** Whether the character is on the desktop, or will be once the chat isn't in use. */
  get standing(): boolean {
    return this.ready && this.wanted;
  }

  /** Whether the user wants the character on the desktop. */
  get wanted(): boolean {
    return !this.spot.hidden;
  }

  show(shown: boolean): void {
    this.change({ hidden: !shown });
  }

  /** Bring the menu up to date. The one on a right-click always is. */
  refreshMenu(): void {
    this.tray.setContextMenu(this.menu());
  }

  /** While the chat is in use the character is there, so that there is only one of them and nothing covers the words. */
  goToChat(inChat: boolean): void {
    this.inChat = inChat;
    if (inChat) this.send("aside", null);
    this.update();
  }

  /** Tell the page something. */
  send(channel: "part" | "waiting" | "hush" | "aside", value?: unknown): void {
    if (!this.window.isDestroyed()) this.window.webContents.send(channel, value);
  }

  private listen(channel: string, act: (argument: unknown) => void): void {
    ipcMain.on(channel, (event: IpcMainEvent, argument: unknown) => {
      if (event.sender === this.window.webContents) act(argument);
    });
  }

  private change(changes: Partial<Spot>): void {
    this.spot = { ...this.spot, ...changes };
    this.options.save(this.spot);
    this.update();
  }

  private update(): void {
    if (this.window.isDestroyed()) return;
    this.refreshMenu();
    this.window.setBounds(this.bounds());
    if (!this.standing || this.inChat) this.window.hide();
    else if (!this.window.isVisible()) this.window.showInactive();
    this.stayOnTop();
  }

  private stayOnTop(): void {
    // This level is above the taskbar too.
    this.window.setAlwaysOnTop(true, "screen-saver");
  }

  private bounds(): Area {
    const main = screen.getPrimaryDisplay();
    return place(this.spot, [main, ...screen.getAllDisplays().filter(({ id }) => id !== main.id)]);
  }

  private reportMouse(): void {
    if (!this.window.isVisible()) return;
    const mouse = screen.getCursorScreenPoint();
    const { x, y } = this.window.getBounds();
    this.window.webContents.send("mouse", { x: mouse.x - x, y: mouse.y - y });
  }

  private drag(grip: Point): void {
    const mouse = screen.getCursorScreenPoint();
    // Always the size it should be: moving alone can make a window grow on scaled Windows screens.
    const { width, height } = this.bounds();
    this.window.setBounds({ x: Math.round(mouse.x - grip.x), y: Math.round(mouse.y - grip.y), width, height });
  }

  private menu(): Menu {
    const size = (label: string, name: Size): MenuItemConstructorOptions => ({
      label,
      type: "radio",
      checked: this.spot.size === name,
      click: () => this.change({ size: name }),
    });
    const labels: Record<Size, string> = { small: "Small", medium: "Medium", large: "Large" };
    return Menu.buildFromTemplate([
      { label: "Open chat", click: this.options.openChat },
      { label: "Show on the desktop", type: "checkbox", checked: this.wanted, click: () => this.show(!this.wanted) },
      { label: "Voice", type: "checkbox", checked: this.options.hasVoice(), click: ({ checked }) => this.options.useVoice(checked) },
      {
        label: "Microphone",
        type: "checkbox",
        checked: this.options.isListening(),
        click: ({ checked }) => this.options.useMicrophone(checked),
      },
      {
        label: "Pause check-ins for an hour",
        type: "checkbox",
        checked: this.options.isPaused(),
        click: ({ checked }) => this.options.pauseCheckIns(checked ? 60 : 0),
      },
      { label: "Size", submenu: (Object.keys(SIZES) as Size[]).map((name) => size(labels[name], name)) },
      { type: "separator" },
      { label: "Quit", click: () => app.quit() },
    ]);
  }

  private popUp(): void {
    // Windows closes a menu on a click elsewhere only if the menu's window had the keyboard.
    this.window.setFocusable(true);
    this.window.focus();
    this.menu().popup({
      window: this.window,
      callback: () => {
        if (this.window.isDestroyed()) return;
        this.window.setFocusable(false);
        this.stayOnTop();
      },
    });
  }
}
