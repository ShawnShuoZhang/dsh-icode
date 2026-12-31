"""Drive the installed iCode Textual UI to check the reference for the DSH views."""
import asyncio
import sys
from pathlib import Path

from chrys.app.tui.app import ChrysApp, main
from chrys.app.tui.widgets.sidebar.panel import SidebarPanel

original_run = ChrysApp.run


def check_buddy_frames():
    from chrys.app.features.buddy.animation import get_idle_frame, get_pet_frame
    from chrys.app.features.buddy.model import Species
    sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
    from reports import buddy_animation, buddy_frame

    for species in Species:
        data = buddy_animation(species)
        frames, idle, pet = data["frames"], data["idle"], data["pet"]
        # Compare the encoded cycles across their wrap points. Reuse each
        # reference bitmap so the test stays cheap even for slow species.
        expected = {}
        for t in range(2 * len(idle)):
            pose = get_idle_frame(species, t)
            if pose not in expected:
                expected[pose] = buddy_frame(species, *pose)
            assert frames[idle[t % len(idle)]] == expected[pose], (species, t)
        for t in range(2 * len(pet)):
            assert frames[pet[t % len(pet)]] == buddy_frame(species, get_pet_frame(t)), (species, t)
    print(f"TUI: {len(Species)} species, native idle, blink and petting frames")


def run_reference(app):
    async def drive(pilot):
        async def expect(*labels):
            # Textual draws asynchronously. Read the rendered terminal cells
            # so hidden actions and off-screen widgets do not count.
            for _ in range(100):
                lines = app.screen._compositor.render_strips()
                text = " ".join(" ".join(line.text for line in lines).split())
                missing = [s for s in labels if s not in text]
                if not missing:
                    return
                await asyncio.sleep(0.1)
            raise AssertionError(f"{type(app.screen).__name__} missing {missing}. Footer: {text[-350:]}")

        try:
            await expect("应用模式：聊天", "审批模式：手动", "ic-test", "发送", "个工具")
            await expect("Ctrl+O", "# 智能体", "$ 模型", "/ 命令", "@ 文件", "! 终端", "Ctrl+J 换行")
            await expect("f1 会话", "f2 智能体", "f4 模型", "f6 日志", "f8 帮助",
                         "f9 主题", "f10 设置", "f12 轨迹", "^g 侧边栏")
            await pilot.pause(0.5)
            await pilot.click("#chat-input")
            await pilot.press(*list("test"), "enter")
            await expect("iCode OK", "复制", "撤回本轮及之后", "新建")
            print("TUI: real chat, approval selector, composer, model, agent, tools, undo and function keys")
            panel = app.screen.query_one(SidebarPanel)
            for name, labels in (
                ("toc", ("1. test",)), ("tasks", ("暂无待办", "暂无后台任务")),
                ("context", ("上下文用量", "词元用量", "已压缩消息")),
                ("hooks", ("没有配置钩子",)), ("debug", ("事件流",)),
                ("buddy", ("尚未孵化伙伴",)), ("workspace", ("工作区", "未指定")),
            ):
                panel.focus_tab("tab-" + name)
                await expect(*labels)
            print("TUI: workspace, conversation outline, tasks, context, hooks, debug and buddy tabs")
            await pilot.click("AppHeader", offset=(6, 0))
            await expect("工作流", "选择并运行工作流")
            await pilot.press("escape", "slash")
            await expect("系统命令", "/new", "/clear", "/resume")
            await pilot.press("escape", "ctrl+u", "f10")
            await expect("通用 模型与智能体 安全管控 会话 工具 通知")
            await pilot.press("escape")
            await pilot.press(*list("long-response"), "enter")
            await expect("正在回复", "排队", "中断")
            await pilot.press("ctrl+b")
            await expect("Ctrl+J 换行 继续")
            print("TUI reference complete: workflow, slash list, six settings tabs, queue, interrupt and continue")
        finally:
            app.exit()

    return original_run(app, headless=True, size=(152, 44), auto_pilot=drive)


check_buddy_frames()
sys.argv = ["icode"]
ChrysApp.run = run_reference
main()
