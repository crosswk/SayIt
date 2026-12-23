// 演示里用的句子：普通人用大白话说想做个什么应用，不用程序员的话。结果是用对应的模板真跑出来的
// （2026-12-23，gpt-6-luna），改了那几份提示词要重新跑一遍，别凭感觉改。官网「怎么写」用的是同一组。

import type { PresetIconId } from '@/components/ui/preset-icon'
import type { Locale } from '@/i18n'

export type DemoApp = 'wechat' | 'whatsapp' | 'teams' | 'outlook' | 'codex'

/** ask：对方先说的那句。没有它，微信里突然冒出一段要求很奇怪（用户 2026-12-23） */
export interface DemoResult { app: DemoApp; style: string; ask: string; text: string }

export interface StylePair {
  said: string
  /** style：用的是哪个模板，和 presetTemplates.ts 里的名字一致 */
  results: [DemoResult, DemoResult]
}

export interface MarketCard { name: string; icon: PresetIconId; author?: string }

export interface DemoText {
  pairs: StylePair[]
  /** 演示的是用户分享的模板，名字别和官方模板重复 */
  market: MarketCard[]
  /** 自己写的、要分享出去的那份 */
  own: MarketCard
}

// i18n-allow-start: 演示句子自带中英两份，不走 locale 文件
export const DEMO_TEXT: Record<Locale, DemoText> = {
  'zh-CN': {
    pairs: [
      {
        said: '嗯，字有点小，我妈看不清，按钮也弄大一点。颜色太花了，背景就用白的吧。然后首页那张图换成风景，不对，换成全家福，下面写上拍照的日期。',
        results: [
          { app: 'wechat', style: '聊天回复', ask: '网页做好了，你看看哪里要改？', text: '字有点小，我妈看不清，按钮也弄大一点，颜色太花了，背景就用白的吧，然后首页那张图换成全家福，下面写上拍照的日期' },
          { app: 'codex', style: 'AI 沟通', ask: '网页做好了，看看哪里要改？', text: '把首页那张图换成全家福，并在下面写上拍照日期。\n要求：\n- 字体调大，方便我妈看清\n- 按钮调大\n- 背景用白色，颜色不要太花' },
        ],
      },
      {
        said: '嗯，合同我看过了没什么问题，就是付款能不能分两次付啊，这周内给我个回复，谢谢。',
        results: [
          { app: 'wechat', style: '聊天回复', ask: '合同看过了吗？', text: '合同我看过了，没什么问题，就是付款能不能分 2 次付啊，这周内给我个回复，谢谢' },
          { app: 'outlook', style: '邮件', ask: '主题：回复：合同', text: '合同我看过了，没什么问题。付款能不能分两次付？\n\n麻烦您本周内回复。\n\n谢谢！' },
        ],
      },
    ],
    market: [
      { name: '朋友圈文案', icon: 'star', author: '小鹿' },
      { name: '客服回复', icon: 'service', author: '阿凯' },
      { name: '读书笔记', icon: 'book', author: '林间' },
    ],
    own: { name: '我的周报', icon: 'chart' },
  },
  en: {
    pairs: [
      {
        said: 'Um, the text is a bit small, my mom can\'t read it, and make the buttons bigger too. The colors are a bit much, just use a white background. Then swap the picture on the home page for the beach one, no, the family photo, and put the date it was taken under it.',
        results: [
          { app: 'whatsapp', style: 'Chat reply', ask: 'The page is ready. Anything to change?', text: 'The text is a bit small, my mom can\'t read it, and make the buttons bigger too. The colors are a bit much, just use a white background. Then swap the picture on the home page for the family photo, and put the date it was taken under it' },
          { app: 'codex', style: 'Talking to AI', ask: 'The page is ready. What should I change?', text: 'Make the text larger so my mom can read it, and make the buttons bigger. Use a white background instead of the current colors.\n\nRequirements:\n- Replace the picture on the home page with the family photo.\n- Put the date it was taken under the photo.' },
        ],
      },
      {
        said: 'Um, I read the contract and it\'s fine, just the payment, could we split it into two, and get back to me this week, thanks.',
        results: [
          { app: 'teams', style: 'Chat reply', ask: 'Have you read the contract?', text: 'I read the contract and it\'s fine. Could we split the payment into 2? Get back to me this week, thanks' },
          { app: 'outlook', style: 'Email', ask: 'Subject: Re: Contract', text: 'I read the contract, and it\'s fine except for the payment. Could we split it into two payments?\n\nCould you get back to me this week?\n\nThanks,' },
        ],
      },
    ],
    market: [
      { name: 'Social posts', icon: 'star', author: 'Maya' },
      { name: 'Support reply', icon: 'service', author: 'Ken' },
      { name: 'Reading notes', icon: 'book', author: 'Lin' },
    ],
    own: { name: 'My weekly report', icon: 'chart' },
  },
}
// i18n-allow-end
