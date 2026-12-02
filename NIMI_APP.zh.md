# Meetily

在电脑上录制会议，按逐字稿时间点回听原声，或将逐字稿整理为可编辑的纪要。

## 第一次使用

1. 打开 **AI models**，为 **Audio Transcribe** 选择支持时间戳的本机模型，为 **Text Generate** 选择摘要模型。**Apply** 会采用这台电脑已选的模型。
2. 选择 **New meeting**，输入会议名称并选择麦克风。需要录下电脑播放的声音时勾选 **Include system audio**，再在系统提示中确认。请让与会者知晓本次录音。
3. 点击 **Record** 开始，可随时暂停和继续。**Stop** 会保存录音并等待最后一段转写。**Save recording for playback** 决定是否保留音频供回放。
4. 已有录音可通过 **Import audio** 导入。在 **Meeting history** 打开会议后，点击 **Play recording** 和时间戳即可回听。**Re-transcribe** 在新结果完成后替换逐字稿。
5. 打开 **Summary**，选择模板并生成纪要。可以编辑结果并导出 Markdown，也可在 **Notes** 写自己的笔记，离开前点击 **Save notes**。

## 会议数据

采集和语音识别均在电脑上进行。转写要求本地执行路线，云端路线会在传送音频给提供方之前被拒绝。摘要使用你选择的文本模型。选择云端模型会将逐字稿和摘要要求发送给该提供方。

逐字稿、个人笔记和纪要存入当前 Electron 配置目录下的 SQLite 数据库。保存的录音和导入的音频在同一资料库目录中。Nimi 托管一份小记录，为当前账号及 App 注册定位资料库。继续使用原开发注册可找回历史会议，新注册和安装版使用各自的目录。录音中途断开时，可以对已经保存的音频执行 **Re-transcribe** 恢复逐字稿。

通过 **Import existing Meetily library** 从旧版 Meetily 的 SQLite 数据库导入会议、逐字稿、笔记与摘要。已有会议保留当前编辑。要恢复旧会议的音频关联，请选择 **Attach existing recording** 并选取原录音。

Web 伴生界面通过 Nimi Home 批准的连接查阅电脑上的会议，使用时需保持电脑端 Meetily 打开。当前桌面开发版导入和重转写需电脑上有 FFmpeg。转写速度取决于本机模型和算力，请在分享前复核逐字稿与纪要。

Meetily 社区版由 Zackriya Solutions 与 Meetily 贡献者开发，采用 MIT 许可证。[帮助与问题反馈](https://github.com/nimiplatform/meetily/issues)
