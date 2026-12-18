import MetricsDashboard from "@/components/MetricsDashboard";
import PanelPrincipal from "@/components/PanelPrincipal";
import AppSidebar from "@/components/AppSidebar";
import MobileHome from "@/components/MobileHome";
import "./whatsapp-dashboard.css";
import "./panel-principal.css";
import "./mobile-home.css";
// En el celular se ve el Inicio móvil; el panel de la computadora queda detrás de "Ver panel completo".
export default function Page(){return <main className="app-shell"><AppSidebar/><MobileHome/><div className="m-desktop-panel"><PanelPrincipal/><MetricsDashboard/></div></main>}
