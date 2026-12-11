import MetricsDashboard from "@/components/MetricsDashboard";
import PanelPrincipal from "@/components/PanelPrincipal";
import AppSidebar from "@/components/AppSidebar";
import "./whatsapp-dashboard.css";
import "./panel-principal.css";
export default function Page(){return <main className="app-shell"><AppSidebar/><PanelPrincipal/><MetricsDashboard/></main>}
