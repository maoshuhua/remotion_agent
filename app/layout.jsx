import './styles/base.css';
import './styles/shell.css';
import './styles/composer.css';
import './styles/video-settings.css';
import './styles/dialogs.css';
import './styles/plan.css';
import './styles/transcript.css';
import './styles/delivery.css';
import './styles/responsive.css';
import './styles/info-form.css';
import './styles/trajectory.css';

export const metadata = {
  title: 'Motion Agent · 创作工作台',
  description: '与 Motion Agent 对话，构思分镜、分析图片、编写动效。',
  icons: { icon: '/mark.svg' },
};
export const viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default function Layout({ children }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body>
        <script
          dangerouslySetInnerHTML={{
            __html: `try{document.documentElement.dataset.theme=localStorage.getItem('motion-theme')||'light'}catch{}`,
          }}
        />
        {children}
      </body>
    </html>
  );
}
