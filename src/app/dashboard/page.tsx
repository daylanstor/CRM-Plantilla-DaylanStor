import MetricsDashboard from "@/components/MetricsDashboard";
import PanelPrincipal from "@/components/PanelPrincipal";
import AppSidebar from "@/components/AppSidebar";
import MobileHome from "@/components/MobileHome";
import "./whatsapp-dashboard.css";
import "./panel-principal.css";
export default function Page(){return <main className="app-shell"><AppSidebar/><MobileHome/><PanelPrincipal/><MetricsDashboard/></main>}
