import { ArrowRight, BookOpen, BriefcaseBusiness, Layers3, Sparkles } from "lucide-react";

import {
  KANVIS_COURSE_URL,
  KANVIS_ENTERPRISE_URL,
  KANVIS_PERSONAL_SYSTEM_URL,
  KANVIS_WORKFLOWS_URL,
} from "../website";

const routes = [
  {
    action: "打开官网工作流",
    description: "进入现在官网的项目中心，查看开源 Skill、工作台和可以接着用的实战案例。",
    eyebrow: "继续探索",
    href: KANVIS_WORKFLOWS_URL,
    icon: Layers3,
    tone: "mint",
    title: "更多工作流与案例",
  },
  {
    action: "打开课程中心",
    description: "实战直播回放和商业专栏都在官网课程页。适合想先看完整过程，再决定下一步。",
    eyebrow: "先看过程",
    href: KANVIS_COURSE_URL,
    icon: BookOpen,
    tone: "violet",
    title: "回看实战课与专栏",
  },
  {
    action: "查看部署服务",
    description: "约 90 分钟远程把剪辑、数字人和现有工具装进你自己的电脑，并打开后续答疑。",
    eyebrow: "已经跑通一条",
    href: KANVIS_PERSONAL_SYSTEM_URL,
    icon: Sparkles,
    tone: "amber",
    title: "把工作流装进我的电脑",
  },
  {
    action: "查看企业方案",
    description: "把剪辑、获客和成交接到团队日常流程里，按业务体量评估合作范围。",
    eyebrow: "团队与企业",
    href: KANVIS_ENTERPRISE_URL,
    icon: BriefcaseBusiness,
    tone: "blue",
    title: "搭建团队生产系统",
  },
] as const;

export function WizardView() {
  return (
    <main className="service-hub">
      <header className="service-hub-hero">
        <span>Kanvis · 工作流与服务</span>
        <h1>把一次剪辑，变成可重复的内容生产线</h1>
        <p>下面四条都会打开现在的 Kanvis 官网，并留在对应页面。当前剪辑工程保持打开。</p>
      </header>
      <section aria-label="工作流与服务选项" className="service-route-grid">
        {routes.map((route, index) => {
          const Icon = route.icon;
          return <article className={`service-route-card ${route.tone}`} key={route.title}>
            <div className="service-route-meta"><span>0{index + 1}</span><em>{route.eyebrow}</em></div>
            <div className="service-route-icon"><Icon size={22} /></div>
            <h2>{route.title}</h2>
            <p>{route.description}</p>
            <a href={route.href} rel="noopener noreferrer" target="_blank">{route.action}<ArrowRight size={14} /></a>
          </article>;
        })}
      </section>
      <aside className="service-hub-note">
        <div><strong>当前视频工程会一直保留</strong><p>所有资源与服务页面都在新标签打开，不会打断剪辑或覆盖项目。</p></div>
        <span>先获得结果，再选择是否需要下一步支持。</span>
      </aside>
    </main>
  );
}
