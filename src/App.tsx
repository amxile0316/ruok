// Modified by the RUOK fork on 2026-11-17: rebranded to RUOK and removed the upstream Pro upgrade route/dialog.
import {GeneralRunWatcher} from './general/GeneralRunWatcher';
import {RouteLoadBoundary} from './workspace/RouteLoadBoundary';
import {ClientUpdate} from './standard/ClientUpdate';
import {Routes,Route,Link,useLocation} from 'react-router';
import {Toaster} from 'sonner';
import {useEffect,useState} from 'react';
import {readUiTheme} from './workspace/ui-theme';
import GeneralEdit from './pages/GeneralEdit';
import GeneralProject from './pages/GeneralProject';
import StyleLibraryPage from './pages/StyleLibraryPage';
import Screen from './pages/OpenScreenWorkspace';
import Home from './pages/WorkspaceHome';
import StudioProjects from './pages/StudioProjects';
import TalkPage from './talk/TalkPage';
import PublishPage from './publish/PublishPage';
import AnalyticsPage from './analytics/AnalyticsPage';
import TopicsPage from './topics/TopicsPage';
import IdeasPage from './ideas/IdeasPage';
import CrmPage from './crm/CrmPage';
import ReaderPage from './reader/ReaderPage';
import MotionPage from './motion/MotionPage';
import {WorkspaceNavigation} from './workspace/WorkspaceNavigation';
import {WorkspaceNavigationProvider} from './workspace/navigation-guard';
import {StandardAbout} from './settings/edition';
function ThemedToaster(){const [theme,setTheme]=useState(readUiTheme);useEffect(()=>{const sync=()=>setTheme(readUiTheme());window.addEventListener('linkreader-ui-theme',sync);window.addEventListener('storage',sync);return()=>{window.removeEventListener('linkreader-ui-theme',sync);window.removeEventListener('storage',sync)}},[]);return <Toaster theme={theme==='warm'?'light':'dark'} richColors position="top-center"/>}
export default function App(){const {pathname}=useLocation();return <WorkspaceNavigationProvider><ClientUpdate/><WorkspaceNavigation/><GeneralRunWatcher/><div className="workspace-content"><RouteLoadBoundary key={pathname}><Routes><Route path="/" element={<Home/>}/><Route path="/general" element={<GeneralEdit/>}/><Route path="/general/projects/:id" element={<GeneralProject/>}/><Route path="/styles" element={<StyleLibraryPage/>}/><Route path="/topics" element={<TopicsPage/>}/><Route path="/ideas" element={<IdeasPage/>}/><Route path="/reader" element={<ReaderPage/>}/><Route path="/talk" element={<TalkPage/>}/><Route path="/motion" element={<MotionPage/>}/><Route path="/publish" element={<PublishPage/>}/><Route path="/analytics" element={<AnalyticsPage/>}/><Route path="/crm" element={<CrmPage/>}/><Route path="/studio" element={<StudioProjects/>}/><Route path="/screen-motion" element={<StudioProjects/>}/><Route path="/screen-motion/projects/:id" element={<Screen/>}/><Route path="/about" element={<div className="system-settings"><header><h1>关于与诊断</h1></header><main><StandardAbout/></main></div>}/><Route path="*" element={<main className="not-found"><section className="not-found__card" aria-labelledby="not-found-title"><p className="not-found__code">404 · 没有这个页面</p><h1 id="not-found-title">页面不存在</h1><p className="not-found__lede">这个地址可能已经移动、拼错，或对应的模块不在这台电脑的版本里。你可以回到首页重新选择入口。</p><div className="not-found__actions"><Link className="not-found__primary" to="/">返回首页</Link><Link className="not-found__ghost" to="/styles">逛逛风格库</Link></div><p className="not-found__hint">也可以从顶部「工作台」切换口播剪辑、通用剪辑或文案发布。</p></section></main>}/></Routes></RouteLoadBoundary></div><ThemedToaster/></WorkspaceNavigationProvider>}
