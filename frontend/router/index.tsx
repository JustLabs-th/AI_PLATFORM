import LogoutIcon from '@mui/icons-material/Logout';
import InfoIcon from '@mui/icons-material/Info';
import PeopleIcon from '@mui/icons-material/People';
import AccountTreeIcon from '@mui/icons-material/AccountTree';
import MenuBookIcon from '@mui/icons-material/MenuBook';
import { Container } from "lucide-react";
import type { ReactNode } from "react";
import HourglassBottomIcon from '@mui/icons-material/HourglassBottom';
import MapIcon from '@mui/icons-material/Map';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import MemoryOutlinedIcon from '@mui/icons-material/MemoryOutlined';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
export interface NavSubItem {
  path: string;
  title: string;
  icon: ReactNode;
  tabIndex: number;
  superadminOnly?: boolean;
}
export interface NavItem {
  path: string;
  title: string;
  icon: ReactNode;
  color: string;
  section: "workspace" | "administration" | "system";
  access?: "authenticated" | "system_admin";
  children?: NavSubItem[];
}

export const pageRouterSafety: NavItem[] = [
  {
    path: "/index/ai-initiative",
    title: "Project",
    icon: <Container size={20} color="#64748B" />,
    color: "#64748B",
    section: "workspace",
  },
  {
    path: "/index/release",
    title: "Release Management",
    icon: <HourglassBottomIcon sx={{ color: "#64748B" }} />,
    color: "#64748B",
    section: "workspace",
  },
  {
    path: "/index/monitoring",
    title: "Project & Edge Monitoring",
    icon: <AccountTreeIcon sx={{ color: "#64748B" }} />,
    color: "#64748B",
    section: "administration",
    access: "system_admin",
  },
  {
    path: "/index/training-ai?tab=factory",
    title: "Factory Mapping",
    icon: <MapIcon sx={{ color: "#64748B" }} />,
    color: "#64748B",
    section: "administration",
  },
  {
    path: "/index/manage-member",
    title: "Manage Member",
    icon: <PeopleIcon sx={{ color: "#64748B" }} />,
    color: "#64748B",
    section: "administration",
    access: "system_admin",
  },
  {
    path: "/index/admin/edge-registry",
    title: "Edge Registry",
    icon: <MemoryOutlinedIcon sx={{ color: "#64748B" }} />,
    color: "#64748B",
    section: "administration",
    access: "system_admin",
  },
  {
    path: "/index/admin/workers",
    title: "Worker Monitor",
    icon: <DnsOutlinedIcon sx={{ color: "#64748B" }} />,
    color: "#64748B",
    section: "administration",
    access: "system_admin",
  },
  {
    path: "/index/admin/python-packages",
    title: "Python Package Registry",
    icon: <Inventory2OutlinedIcon sx={{ color: "#64748B" }} />,
    color: "#64748B",
    section: "administration",
    access: "system_admin",
  },
  {
    path: "/index/docs",
    title: "System Architecture",
    icon: <MenuBookIcon sx={{ color: "#64748B" }} />,
    color: "#64748B",
    section: "system",
  },
  {
    path: "/index/about",
    title: "About Us",
    icon: <InfoIcon sx={{ color: "#64748B" }} />,
    color: "#64748B",
    section: "system",
  },
  {
    path: "#",
    title: "Logout",
    icon: <LogoutIcon sx={{ color: "#DC2626" }} />,
    color: "#DC2626",
    section: "system",
  },
];
