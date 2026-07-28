"use client";
import React, { useState } from "react";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import { Box } from "@mui/material";
import { useRouter } from "next/navigation";

interface AlertExpiredProps {
  inpage?: boolean;
}

const AlertExpired: React.FC<AlertExpiredProps> = ({ inpage }) => {
  const router = useRouter();
  const [open, setOpen] = useState<boolean>(true);

  const handleRelogin = () => {
    setOpen(false);
    localStorage.removeItem("userToken");
    localStorage.removeItem("userTokenExpires");
    router.push("/");
  };

  if (inpage) {
    // Inline paper version
    return (
      <Box
        display="flex"
        justifyContent="center"
        alignItems="center"
        minHeight="89vh" // ให้เต็มหน้าจอแนวตั้ง
        px={2} // padding ซ้ายขวา สำหรับมือถือ
      >
        <Paper
          elevation={0}
          sx={{
            p: { xs: 2, sm: 3, md: 4 }, // padding ภายใน Paper ตามขนาดหน้าจอ
            width: "100%",
            maxWidth: { xs: "100%", sm: 600, md: 800 }, // ขนาดสูงสุดแตกต่างกัน
            textAlign: "center",
            borderRadius: 2, // ปรับมุมให้สวยขึ้นบนมือถือ
          }}
        >
          <Typography
            variant="h6"
            color="error"
            gutterBottom
            sx={{
              fontWeight: "bold",
              fontSize: { xs: "1rem", sm: "1.25rem", md: "1.5rem" }, // ปรับขนาดตัวอักษร responsive
            }}
          >
            ไม่มีสิทธิเข้าหน้านี้! เนื่องจากหมดอายุการใช้งาน
          </Typography>
          <Typography
            variant="body1"
            gutterBottom
            sx={{
              mb: 2,
              display: "block",
              fontSize: { xs: "0.875rem", sm: "1rem", md: "1.125rem" }, // ปรับขนาดข้อความ responsive
              textAlign: "justify",
              color: "text.secondary",
            }}
            color="text.secondary"
          >
            ต้องเข้าสู่ระบบก่อนจึงจะสามารถใช้งานหน้านี้ได้
            เนื่องจากข้อมูลหรือฟีเจอร์ที่คุณกำลังพยายามเข้าถึงนั้น มีความสำคัญ
            การล็อกอินจะช่วยให้ระบบสามารถยืนยันตัวตนของคุณ,
            ป้องกันการเข้าถึงโดยบุคคลอื่นที่ไม่ได้รับอนุญาต,
            และทำให้สามารถบันทึกกิจกรรมต่างๆ ของผู้ใช้ได้อย่างถูกต้อง.
            กรุณากดปุ่มด้านล่างเพื่อเข้าสู่ระบบอีกครั้ง
            จากนั้นคุณจะสามารถเข้าถึงฟีเจอร์ทั้งหมดของแอปได้อย่างปลอดภัย.
          </Typography>
          <Button
            variant="contained"
            color="primary"
            onClick={handleRelogin}
            sx={{
              width: { xs: "100%", sm: "auto" }, // บนมือถือเต็มความกว้าง
              fontSize: { xs: "0.875rem", sm: "1rem" },
              mt: 1,
            }}
          >
            โปรดเข้าสู่ระบบเพื่อใช้งาน
          </Button>
        </Paper>
      </Box>
    );
  }

  // Default dialog version
  return (
    <Dialog
      open={open}
      aria-labelledby="alert-dialog-title"
      aria-describedby="alert-dialog-description"
    >
      <DialogTitle id="alert-dialog-title" sx={{ color: "red" }}>
        SESSION EXPIRED!
      </DialogTitle>
      <DialogContent>
        <DialogContentText id="alert-dialog-description">
          Your session has expired. Please log in again to continue using the
          app.
        </DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={handleRelogin} autoFocus>
          Log in again
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default AlertExpired;
