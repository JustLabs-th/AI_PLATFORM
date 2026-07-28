"use client";

import ProtectedRoute from "../../../components/ProtectedRoute";
import {
  useMediaQuery,
  useTheme,
  Typography,
  Box,
  Card,
  CardContent,
  Grid,
  Avatar,
  Chip,
  Link,
} from "@mui/material";
import {
  Email as EmailIcon,
  Phone as PhoneIcon,
  GitHub as GitHubIcon,
  LocationOn as LocationIcon,
} from "@mui/icons-material";
import Image from "next/image";
import thumbnail_image_d from "../../../public/thumbnail_image_d.jpg";
import thumbnail_image_f from "../../../public/thumbnail_image_f.jpg";
import srt_logo from "../../../public/srt_logo.png";
import tsx from "../../../public/tsx.png";
import sql from "../../../public/sql.png";
import react from "../../../public/react.png";
import redis from "../../../public/redis.png";
import sumitomo from "../../../public/sumitomo.png";
const About: React.FC = () => {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));
  const technologies = [
    {
      name: "Next.js",
      icon: (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          fill="none"
          viewBox="0 0 394 80"
          width={155}
          height={50}
        >
          <path
            fill="#4caf50"
            d="M262 0h68.5v12.7h-27.2v66.6h-13.6V12.7H262V0ZM149 0v12.7H94v20.4h44.3v12.6H94v21h55v12.6H80.5V0h68.7zm34.3 0h-17.8l63.8 79.4h17.9l-32-39.7 32-39.6h-17.9l-23 28.6-23-28.6zm18.3 56.7-9-11-27.1 33.7h17.8l18.3-22.7z"
          />
          <path
            fill="#000"
            d="M81 79.3 17 0H0v79.3h13.6V17l50.2 62.3H81Zm252.6-.4c-1 0-1.8-.4-2.5-1s-1.1-1.6-1.1-2.6.3-1.8 1-2.5 1.6-1 2.6-1 1.8.3 2.5 1a3.4 3.4 0 0 1 .6 4.3 3.7 3.7 0 0 1-3 1.8zm23.2-33.5h6v23.3c0 2.1-.4 4-1.3 5.5a9.1 9.1 0 0 1-3.8 3.5c-1.6.8-3.5 1.3-5.7 1.3-2 0-3.7-.4-5.3-1s-2.8-1.8-3.7-3.2c-.9-1.3-1.4-3-1.4-5h6c.1.8.3 1.6.7 2.2s1 1.2 1.6 1.5c.7.4 1.5.5 2.4.5 1 0 1.8-.2 2.4-.6a4 4 0 0 0 1.6-1.8c.3-.8.5-1.8.5-3V45.5zm30.9 9.1a4.4 4.4 0 0 0-2-3.3 7.5 7.5 0 0 0-4.3-1.1c-1.3 0-2.4.2-3.3.5-.9.4-1.6 1-2 1.6a3.5 3.5 0 0 0-.3 4c.3.5.7.9 1.3 1.2l1.8 1 2 .5 3.2.8c1.3.3 2.5.7 3.7 1.2a13 13 0 0 1 3.2 1.8 8.1 8.1 0 0 1 3 6.5c0 2-.5 3.7-1.5 5.1a10 10 0 0 1-4.4 3.5c-1.8.8-4.1 1.2-6.8 1.2-2.6 0-4.9-.4-6.8-1.2-2-.8-3.4-2-4.5-3.5a10 10 0 0 1-1.7-5.6h6a5 5 0 0 0 3.5 4.6c1 .4 2.2.6 3.4.6 1.3 0 2.5-.2 3.5-.6 1-.4 1.8-1 2.4-1.7a4 4 0 0 0 .8-2.4c0-.9-.2-1.6-.7-2.2a11 11 0 0 0-2.1-1.4l-3.2-1-3.8-1c-2.8-.7-5-1.7-6.6-3.2a7.2 7.2 0 0 1-2.4-5.7 8 8 0 0 1 1.7-5 10 10 0 0 1 4.3-3.5c2-.8 4-1.2 6.4-1.2 2.3 0 4.4.4 6.2 1.2 1.8.8 3.2 2 4.3 3.4 1 1.4 1.5 3 1.5 5h-5.8z"
          />
        </svg>
      ),
      description:
        "React framework for production-grade applications with server-side rendering and static site generation.",
      color: "#4caf50",
      link: "https://nextjs.org/docs",
    },
    {
      name: "TypeScript",
      icon: <Image src={tsx} alt="TypeScript Logo" height={50} />,
      description:
        "Strongly typed programming language that builds on JavaScript for better developer experience.",
      color: "#4caf50",
      link: "https://www.typescriptlang.org/docs/",
    },
    /*     {
      name: "SQL Server",
      icon: <Image src={sql} alt="SQL Server Logo" height={65} />,
      description:
        "Enterprise-grade relational database management system for robust data storage and retrieval.",
      color: "#4caf50",
      link: "https://learn.microsoft.com/en-us/sql/sql-server/",
    }, */
    {
      name: "Caching",
      icon: <Image src={redis} alt="React Logo" height={65} />,
      description:
        "High-performance caching solutions for improved application speed and user experience.",
      color: "#4caf50",
      link: "https://redis.io/docs/",
    },
    /*     {
      name: "MUI",
      icon: (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 20"
          width={100}
          height={45}
          fill="none"
        >
          <path
            fill="#0073E6"
            fillRule="evenodd"
            d="M24 5.601V1.592a.344.344 0 0 0-.514-.298l-2.64 1.508a.688.688 0 0 0-.346.597v4.009c0 .264.285.43.514.298l2.64-1.508A.688.688 0 0 0 24 5.6ZM.515 1.295l7.643 4.383a.688.688 0 0 0 .684 0l7.643-4.383a.344.344 0 0 1 .515.298v12.03c0 .235-.12.453-.319.58l-4.65 2.953 3.11 1.832c.22.13.495.127.713-.009l4.61-2.878a.344.344 0 0 0 .161-.292v-4.085c0-.254.14-.486.362-.606l2.507-1.346a.344.344 0 0 1 .506.303v7.531c0 .244-.13.47-.34.593l-7.834 4.592a.688.688 0 0 1-.71-.009l-5.953-3.681A.344.344 0 0 1 9 18.808v-3.624c0-.115.057-.222.153-.286l4.04-2.694a.688.688 0 0 0 .307-.572v-4.39a.137.137 0 0 0-.208-.117l-4.44 2.664a.688.688 0 0 1-.705.002L3.645 7.123a.138.138 0 0 0-.208.118v7.933a.344.344 0 0 1-.52.295L.5 14.019C.19 13.833 0 13.497 0 13.135V1.593c0-.264.286-.43.515-.298Z"
            clipRule="evenodd"
          />
        </svg>
      ),
      description:
        "Material UI for building beautiful and responsive React interfaces.",
      color: "#4caf50",
      link: "https://mui.com/material-ui/getting-started/overview/",
    }, */
    {
      name: "React",
      icon: <Image src={react} alt="React Logo" height={65} />,
      description: "JavaScript library for building user interfaces and SPAs.",
      color: "#4caf50",
      link: "https://reactjs.org/docs/getting-started.html",
    },
  ];
  const contactInfo = [
    {
      icon: <EmailIcon sx={{ color: "#EA4335" }} />,
      label: "Email",
      value: "poomkiad_k@sumitomorubber.co.th",
      link: "mailto:Poomkiad_k@sumitomorubber.co.th",
    },
    {
      icon: <PhoneIcon sx={{ color: "#34A853" }} />,
      label: "Phone",
      value: "3611 Poomkiad",
      link: "tel:+6602xxxxxxx",
    },
    {
      icon: <LocationIcon sx={{ color: "#FBBC04" }} />,
      label: "Location",
      value: "Sumitomorubber, Rayong Thailand",
      link: null,
    },
    {
      icon: <GitHubIcon sx={{ color: "#333" }} />,
      label: "GitHub",
      value: "https://github.com/poomkiadpoomphumi",
      link: "https://github.com/poomkiadpoomphumi",
    },
  ];

  return (
    <ProtectedRoute>
      {/* ใช้ Container แทน Box เพื่อจัดการ responsive ที่ดีขึ้น */}
      {/* Header */}
      <Box mb={2}>
        <Typography
          variant={"h5"}
          sx={{
            fontSize: "1.5rem",
            lineHeight: 1.2,
            flex: 1,
            minWidth: { xs: "100%", sm: "auto" },
            fontWeight: 600,
          }}
        >
          About Us
        </Typography>
      </Box>
      {/* About Section - ใช้ width: 100% เพื่อให้ยืดเต็ม */}
      <Card
        sx={{
          mb: 2,
          borderRadius: 2,
          boxShadow: 3,
          width: "100%", // บังคับให้ยืดเต็ม
          maxWidth: "100%", // ให้ใช้พื้นที่เต็มใน container
        }}
      >
        <CardContent sx={{ p: { xs: 3, md: 4 } }}>
          <Box
            display="flex"
            alignItems="center"
            mb={3}
            flexDirection={{ xs: "column", sm: "row" }}
            textAlign={{ xs: "center", sm: "left" }}
          >
            <Avatar
              sx={{
                width: { xs: 60, md: 80 },
                height: { xs: 60, md: 80 },
                mr: { xs: 0, sm: 3 },
                mb: { xs: 2, sm: 0 },
                bgcolor: "transparent",
                border: `1px solid ${
                  theme.palette.mode === "dark"
                    ? "rgba(255,255,255,0.3)"
                    : "rgba(0,0,0,0.1)"
                }`,
              }}
            >
              <Image src={sumitomo} alt="Sumitomo Logo" height={isMobile?40:60} />
            </Avatar>
            <Box>
              <Typography
                variant="h4"
                gutterBottom
                sx={{
                  fontWeight: 600,
                  fontSize: { xs: "1.5rem", sm: "2rem", md: "2.5rem" },
                }}
              >
                Sumitomorubber Thailand
              </Typography>
              <Typography variant="subtitle1" color="text.secondary">
                Engineer DX-FA Digital transformation
              </Typography>
            </Box>
          </Box>

          <Typography variant="body1" paragraph sx={{ lineHeight: 1.7 }}>
            We are a technology-driven company specializing in modern web
            development solutions. Our team focuses on creating robust, scalable
            applications using cutting-edge technologies and best practices to
            deliver exceptional user experiences.
          </Typography>

          <Typography variant="body1" sx={{ lineHeight: 1.7 }}>
            With expertise in full-stack development, we help businesses
            transform their digital presence through innovative solutions,
            efficient database management, and performance optimization.
          </Typography>
        </CardContent>
      </Card>
      {/* Technology Stack */}
      <Box mb={2}>
        <Typography
          variant="h5"
          gutterBottom
          sx={{
            fontWeight: 600,
            mb: 2,
            fontSize: { xs: "1.25rem", sm: "1.5rem", md: "1.75rem" },
          }}
        >
          Technologies We Use
        </Typography>
        <Grid container spacing={3}>
          {technologies.map(
            ({ name, icon, description, color, link }, index) => (
              <Grid
                key={index}
                size={{
                  xs: 12,
                  sm: 6,
                  md: 3
                }}>
                <a
                  href={link}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ textDecoration: "none" }}
                >
                  <Card
                    sx={{
                      height: "100%",
                      borderRadius: 2,
                      boxShadow: 2,
                      transition: "transform 0.3s, box-shadow 0.3s",
                      "&:hover": {
                        transform: "translateY(-5px)",
                        boxShadow: 4,
                      },
                    }}
                  >
                    <CardContent sx={{ textAlign: "center", p: 3 }}>
                      <Box sx={{ pb: 1 }}>{icon}</Box>
                      <Typography
                        variant="h6"
                        gutterBottom
                        sx={{ fontWeight: 600, color: "text.primary" }}
                      >
                        {name}
                      </Typography>
                      <Typography
                        variant="body2"
                        color="text.secondary"
                        sx={{ lineHeight: 1.6 }}
                      >
                        {description}
                      </Typography>
                      <Box mt={2}>
                        <Chip
                          label="In Use"
                          size="small"
                          sx={{
                            bgcolor: `${color}15`,
                            color: color,
                            fontWeight: 500,
                          }}
                        />
                      </Box>
                    </CardContent>
                  </Card>
                </a>
              </Grid>
            )
          )}
        </Grid>
      </Box>
      {/* Contact Information - แก้ไขให้ยืดเต็มและใช้ Grid ที่ดีขึ้น */}
      <Card
        sx={{
          borderRadius: 2,
          boxShadow: 3,
          width: "100%", // บังคับให้ยืดเต็ม
          maxWidth: "100%", // ให้ใช้พื้นที่เต็มใน container
        }}
      >
        <CardContent sx={{ p: { xs: 3, md: 4 }, position: "relative" }}>
          <Grid container spacing={4}>
            {/* ซ้าย: ข้อมูลติดต่อ */}
            <Grid
              size={{
                xs: 12,
                lg: 6
              }}>
              <Typography
                variant="h5"
                gutterBottom
                sx={{
                  fontWeight: 600,
                  mb: 3,
                  fontSize: { xs: "1.25rem", sm: "1.5rem", md: "1.75rem" },
                }}
              >
                Contact Us
              </Typography>
              <Grid container spacing={2} mt={2}>
                {contactInfo.map((contact, index) => (
                  <Grid
                    key={index}
                    mb={3}
                    size={{
                      xs: 12,
                      sm: 6
                    }}>
                    <Box display="flex" alignItems="center" gap={2}>
                      <Avatar
                        sx={{ bgcolor: `${contact.icon.props.sx.color}15` }}
                      >
                        {contact.icon}
                      </Avatar>
                      <Box>
                        <Typography variant="subtitle2" color="text.secondary">
                          {contact.label}
                        </Typography>
                        {contact.link ? (
                          <Link
                            href={contact.link}
                            sx={{
                              textDecoration: "none",
                              color: theme.palette.text.primary,
                              "&:hover": {
                                color: theme.palette.primary.main,
                              },
                            }}
                          >
                            <Typography
                              variant="body1"
                              sx={{ fontWeight: 500 }}
                            >
                              {contact.value}
                            </Typography>
                          </Link>
                        ) : (
                          <Typography variant="body1" sx={{ fontWeight: 500 }}>
                            {contact.value}
                          </Typography>
                        )}
                      </Box>
                    </Box>
                  </Grid>
                ))}
              </Grid>
            </Grid>

            {/* ขวา: Map */}
            <Grid
              size={{
                xs: 12,
                lg: 6
              }}>
              <Typography
                variant="h5"
                gutterBottom
                sx={{
                  fontWeight: 600,
                  mb: 3,
                  fontSize: { xs: "1.25rem", sm: "1.5rem", md: "1.75rem" },
                }}
              >
                Company Location
              </Typography>
              <Box
                sx={{
                  width: "100%",
                  height: { xs: 250, sm: 300, md: 350, lg: 400 },
                  borderRadius: 2,
                  overflow: "hidden",
                }}
              >
                <iframe
                  src="https://www.google.com/maps/embed?pb=!1m14!1m8!1m3!1d6730.670998751347!2d101.11703612872245!3d12.962285669796557!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x3102c258f04be213%3A0x2b025d04a5e9b0da!2z4Lia4Lij4Li04Lip4Lix4LiX4LiL4Li54Lih4Li04LmC4LiV4LmC4Lih4Lij4Lix4Lia4LmA4Lia4Lit4Lij4LmMIOC5hOC4l-C4ouC5geC4peC4meC4lOC5jCDguIjguLPguIHguLHguJQ!5e0!3m2!1sth!2sth!4v1758257527395!5m2!1sth!2sth"
                  width="100%"
                  height="100%"
                  style={{ border: 0 }}
                  allowFullScreen
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                />
              </Box>
            </Grid>
          </Grid>

          {/* Logos: มุมล่างซ้ายของ Card */}
          <Box
            sx={{
              position: { xs: "static", lg: "absolute" },
              bottom: { lg: 16 },
              left: { lg: 16 },
              display: "flex",
              gap: 0.5,
              flexWrap: "wrap",
              mt: { xs: 3, lg: 0 },
              justifyContent: { xs: "center", lg: "flex-start" },
            }}
          >
            {[thumbnail_image_d, thumbnail_image_f, srt_logo].map(
              (src, index) => {
                const isSrtLogo = src === srt_logo;
                return (
                  <Box key={index} sx={{ cursor: "pointer" }}>
                    <Image
                      src={src}
                      alt={`logo-${index}`}
                      height={isMobile ? 27 : 40}
                      style={{
                        objectFit: "contain",
                        filter:
                          isSrtLogo && theme.palette.mode === "dark"
                            ? "invert(1)"
                            : "none",
                      }}
                      onClick={() => window.location.reload()}
                    />
                  </Box>
                );
              }
            )}
          </Box>
        </CardContent>
      </Card>
    </ProtectedRoute>
  );
};

export default About;
