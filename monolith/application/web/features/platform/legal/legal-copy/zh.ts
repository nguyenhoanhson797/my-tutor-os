import {
  LEGAL_CHALLENGE_PROVIDER,
  LEGAL_CDN_PROVIDER,
  LEGAL_CONTACT_EMAIL,
  LEGAL_EMAIL_PROVIDER,
  LEGAL_ENTITY_CITY,
  LEGAL_ENTITY_COUNTRY,
  LEGAL_ENTITY_NAME,
  LEGAL_HOSTING_PROVIDER,
  LEGAL_HOSTING_REGION,
} from "../legal-shared";
import type { LegalCopy } from "../legal-types";

const ENTITY = `${LEGAL_ENTITY_NAME}, ${LEGAL_ENTITY_CITY}, ${LEGAL_ENTITY_COUNTRY}`;

const AGE =
  "The service is intended for users aged 16 and over. Sign-up asks you to confirm that you are 16 or older, and we do not create an account if you are not. We do not yet offer a way for a parent or guardian to consent for a younger learner, so accounts for under-16s are not created. We do not knowingly collect personal data from anyone younger. If you believe a child has an account, contact us and we will delete it.";

export const zh: LegalCopy = {
  privacy: {
    id: "privacy",
    title: "隐私政策",
    intro:
      "本政策说明您使用 MyTutorOS 时我们会保存哪些信息、这些信息存放在哪里、我们保留多久，以及您如何取回或删除这些信息。本政策涵盖账户、课程、学习记录、上传文件和导师。它不涵盖我们链接到的网站。",
    sections: [
      {
        id: "who-we-are",
        title: "我们是谁",
        paragraphs: [
          `MyTutorOS 是该服务。运营该服务并对您的个人数据负责的法律实体是 ${ENTITY}。如对本政策有任何疑问，请写信至 ${LEGAL_CONTACT_EMAIL}。`,
        ],
      },
      {
        id: "what-we-store",
        title: "我们保存什么",
        paragraphs: [
          "我们保存服务运行所需的信息。您可以在“账户和数据”中查看并删除自己的记录。",
        ],
        bullets: [
          "账户：显示名称、电子邮件地址、加盐的密码哈希、您的电子邮件是否已验证，以及让您保持登录状态的会话 Cookie。",
          "登录关联：如果您使用 Google，则为 Google 账户标识符和您关联的电子邮件地址。恢复和验证令牌以哈希形式存储并会过期。",
          "学习：您注册的课程、课程和测验进度、尝试记录、您保存的笔记，以及您创建的规划器或计划记录。",
          "创作：您创建的课程、课程内容、问题和图片、其版本，以及您应用的分发设置。",
          "上传：您附加的文件和图片，私密存储在我们的服务器上。上传内容在提供前会进行恶意软件扫描。",
          "导师：启用 AI 导师时的对话、消息和工具结果，以及它保存的关于您的记忆笔记，以便后续回答有上下文。",
          "提供商密钥：如果您连接自己的模型提供商，密钥会被加密，仅显示最后四个字符。",
          "邀请：您邀请的电子邮件地址、其所属的课程和工作区，以及邀请是否已被接受。",
          "运营：速率限制计数器、请求和安全日志，以及不含内容的审计记录，例如谁在何时删除了课程。",
        ],
      },
      {
        id: "sensitive-data",
        title: "Sensitive personal data",
        paragraphs: [
          "Some of what you write can be sensitive personal data under Vietnamese law, for example information about your health, your beliefs or your private life. Notes, the tutor's memory of you and messages you send to the AI tutor can hold this kind of data. You can delete notes and memory items at any time.",
        ],
      },
      {
        id: "where-it-lives",
        title: "数据存放在哪里",
        paragraphs: [
          `账户、课程和学习记录保存在我们自己服务器上的 PostgreSQL 数据库中，上传的文件和生成的图片保存在同一台服务器的磁盘上。Redis 保存短期标识符和速率限制计数器，不保存您的内容。服务运行在 ${LEGAL_HOSTING_PROVIDER} 的 ${LEGAL_HOSTING_REGION} 可用区。`,
          `事务性电子邮件通过 ${LEGAL_EMAIL_PROVIDER}（smtp-relay.brevo.com）以 ${LEGAL_CONTACT_EMAIL} 发送。${LEGAL_CDN_PROVIDER} 提供 DNS 和电子邮件路由，${LEGAL_CHALLENGE_PROVIDER} 提供注册验证。Some of our providers store or process data outside Viet Nam.`,
        ],
      },
      {
        id: "ai",
        title: "AI 导师",
        paragraphs: [
          "AI 导师和代理在发布部署中处于关闭状态。关闭期间，您的课程内容、笔记和消息不会发送给任何模型提供商。",
          "如果我们启用导师，它会将您请求所需的内容发送给您或运营方配置的模型提供商，并将回复返回给您。本政策将在启用前指明该提供商。如果您保存自己的提供商密钥，我们仅将其用于您向该提供商发出的请求；密钥在静态存储时加密，无法完整读回。",
          "您可以在“账户”、“您的代理知道什么”中查看、更正、导出和删除导师记住的内容。",
        ],
      },
      {
        id: "why",
        title: "我们为何处理数据",
        paragraphs: [
          "我们处理个人数据是为了创建和保护您的账户、提供您请求的课程和邀请、保持服务可靠、调查滥用行为并履行法律义务。在适用 GDPR 或英国 GDPR 的情况下，我们的依据是履行合同、我们在运营安全服务方面的正当利益，以及我们征求同意时的同意。",
        ],
      },
      {
        id: "sharing",
        title: "还有谁可以看到数据",
        paragraphs: [
          "与您共享课程的人可以看到该课程，但看不到您的个人学习记录。工作区成员可以看到工作区内容。我们的服务提供商按照我们的指示处理数据：托管、电子邮件和注册验证。我们不出售个人数据。",
          "启用时，注册验证使用 Cloudflare Turnstile；当您选择“使用 Google 继续”时，Google 会收到登录请求。",
        ],
      },
      {
        id: "retention",
        title: "我们保留多久",
        paragraphs: [
          "账户、课程和学习记录在您的账户存在期间保留。您可以随时自行删除账户。",
          "当您删除账户时，我们会先将其停用，使其无法再次使用，然后删除本政策所列的记录：注册、进度、尝试、笔记、学习命令、规划器、计划、记忆和掌握记录、代理任务和包结果。我们会撤销会话和身份令牌，并清除您的私有文件。",
          "您的账户行会变成一条无法识别身份的停用记录，以便组织记录保留其引用。其他学习者的进度不会被删除。您撰写的草稿会被清空；如果您发布过课程，其已发布版本会保留校验和并进入人工审核，它仍需的教学文件会被隔离。",
          "删除台账仅保存您的账户标识符、删除时间和完成标记，并至少保留 60 天。加密备份保留 30 天，因此已删除的记录会随备份过期而消失。从未附加的上传内容会在 24 小时内过期。请求和安全日志最多保留 30 天，且不含内容。",
        ],
      },
      {
        id: "choices",
        title: "您的选择和权利",
        paragraphs: [
          "在“账户和数据”中，您可以下载个人学习记录的副本（使用当前密码确认）、查看导师记住的内容，并删除账户（使用密码并输入 DELETE 确认）。",
          `You have the right to access, correct, restrict or object to processing, and to withdraw consent for optional purposes. We will acknowledge each request within 2 working days. We will complete access and correction requests within 10 days, erasure requests within 20 days, and restriction, objection and withdrawal-of-consent requests within 15 days, counted from when we receive the request. Write to ${LEGAL_CONTACT_EMAIL} to use these rights.`,
          "You may also complain to A05, the Department of Cybersecurity and High-Tech Crime Prevention, Ministry of Public Security of Viet Nam.",
        ],
      },
      {
        id: "cookies",
        title: "Cookie",
        paragraphs: [
          "我们设置一个会话 Cookie 以保持您登录。它带有 HttpOnly 属性，页面脚本无法读取。如果启用了注册验证，Cloudflare Turnstile 可能会设置自己的 Cookie，以区分人和机器人。我们不使用广告或跨站跟踪 Cookie。",
        ],
      },
      {
        id: "children",
        title: "儿童与年龄",
        paragraphs: [AGE],
      },
      {
        id: "breach",
        title: "Breach notice",
        paragraphs: [
          `If a breach of personal data could harm you, we will tell you without undue delay. The message will say when and how we found it, what kind of data was affected, what harm it could cause, what we have done and are doing, what you can do, and who to contact: ${LEGAL_CONTACT_EMAIL}.`,
          "We report a breach that may harm people to the authority, A05, within 72 hours of detection.",
        ],
      },
      {
        id: "changes",
        title: "本政策的变更",
        paragraphs: [
          "如果我们改变处理个人数据的方式，我们会更新本页面，对于重大变更，我们会在变更生效前在产品内或通过电子邮件通知您。",
        ],
      },
    ],
  },
  terms: {
    id: "terms",
    title: "服务条款",
    intro:
      "本条款是您与 MyTutorOS 之间关于使用托管服务的协议。创建账户即表示您接受本条款。如果您代表组织使用本服务，您确认您有权代表该组织接受本条款。",
    sections: [
      {
        id: "agreement",
        title: "协议",
        paragraphs: [
          `本服务由 ${ENTITY} 运营。本条款涵盖本域名下的托管服务，不涵盖您自行运行的任何副本。`,
        ],
      },
      {
        id: "accounts",
        title: "账户",
        paragraphs: [
          "请提供准确的账户信息并妥善保管您的密码。",
          AGE,
          "您对您账户下的活动负责。如果您认为他人可以访问，请告诉我们。",
        ],
      },
      {
        id: "acceptable-use",
        title: "可接受的使用",
        paragraphs: [
          "请勿上传违法内容、侵犯他人权利、试图破坏租户隔离、探测其他账户或使服务过载，也不要利用本服务发送垃圾信息。我们可能会暂停对服务或他人构成风险的账户。",
        ],
      },
      {
        id: "your-content",
        title: "您的内容",
        paragraphs: [
          "您保留您创建的课程、课程内容和文件的所有权。您授予我们托管、备份、扫描并向您共享对象展示这些内容所需的许可。您有责任确保您上传的内容拥有相应权利。",
          "如果您删除账户，您已发布课程的处理方式在《隐私政策》中说明：草稿会被清空，已发布版本保留校验和并进入人工审核，其他学习者的进度不会被删除。",
        ],
      },
      {
        id: "sharing",
        title: "共享与邀请",
        paragraphs: [
          "共享课程会让您邀请的人访问该课程，而不是您的个人学习记录。邀请仅限单次使用并会过期。工作区所有者控制谁属于其工作区。",
        ],
      },
      {
        id: "ai",
        title: "AI 功能",
        paragraphs: [
          "AI 导师和代理在发布部署中处于关闭状态。启用后，回答由模型提供商生成，可能出错。请勿依赖它们获取法律、医疗、财务或安全关键建议。如果您连接自己的提供商密钥，您对该提供商的使用也受其条款约束。",
        ],
      },
      {
        id: "availability",
        title: "可用性与变更",
        paragraphs: [
          "在发布期间，本服务按现状提供。我们可能会更改、暂停或撤销功能，并会尽量通知对您的使用有重大影响的变更。我们不承诺服务不中断。",
        ],
      },
      {
        id: "liability",
        title: "免责声明与责任",
        paragraphs: [
          "在法律允许的范围内，本服务不提供保证，我们的全部责任以您在索赔前十二个月内向我们支付的总金额为限。本条款中的任何内容均不限制依法不能限制的责任，也不剥夺您作为消费者的权利。",
        ],
      },
      {
        id: "notices",
        title: "开源声明",
        paragraphs: [
          "本服务运行开源软件。本应用采用 Apache-2.0 许可。部分组件保留自己的许可，其中两个采用 AGPL-3.0：PyMuPDF（本服务用于读取和渲染 PDF）和 MinIO（对象存储，按固定的上游版本未经修改构建）。每个组件及其许可均列在开源声明页面（/licenses）上，该页面链接到每个组件的上游源代码。本条款中的任何内容均不限制您在这些许可下享有的权利。",
        ],
      },
      {
        id: "termination",
        title: "终止协议",
        paragraphs: [
          "您可以随时停止使用本服务并删除账户。对于严重违反本条款的行为，我们可能会暂停或终止访问，并在实际可行时通知您。",
        ],
      },
      {
        id: "law",
        title: "适用法律",
        paragraphs: [
          "本条款受 Viet Nam 法律管辖，争议由 Ho Chi Minh City, Viet Nam 的法院管辖。",
        ],
      },
      {
        id: "changes",
        title: "本条款的变更",
        paragraphs: [
          "我们可能会随着服务的发展更新本条款。我们会在本页面发布新版本，对于重大变更，我们会在其生效前在产品内或通过电子邮件通知您。变更后继续使用本服务即表示您接受更新后的条款。",
        ],
      },
      {
        id: "contact",
        title: "联系",
        paragraphs: [`有关本条款的问题：${LEGAL_CONTACT_EMAIL}。`],
      },
    ],
  },
};
