"use client";
import React from "react";
import { createTheme, ThemeProvider } from "@mui/material/styles";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";

// สร้าง theme แบบ Light
const lightTheme = createTheme({
  palette: {
    mode: "light",
  },
});

const InternalError: React.FC = () => {
  return (
    <ThemeProvider theme={lightTheme}>
      <Dialog
        fullScreen
        open={true}
        aria-labelledby="alert-dialog-title"
        aria-describedby="alert-dialog-description"
      >
        <DialogContent
          sx={{
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            alignItems: "center",
            textAlign: "center",
          }}
        >
          <DialogContentText
            id="alert-dialog-description"
            sx={{
              fontSize: "25px",
              color: "#000", // สีดำใน light mode
              backgroundImage: "url(/dribbble_1.gif)",
              backgroundSize: "cover",
              backgroundPosition: "center",
              backgroundRepeat: "no-repeat",
            }}
          >
            <b style={{ fontSize: "50px", color: "red" }}>
              500 (Internal Server Error)
            </b>
            <br />
            <br />
            <br />
            <br />
            <br />
            <br />
            <br />
            <br />
            (DX-FA DIGITAL TRANFORMATION พบปัญหาติดต่อ ภูมิเกียรติ กุนอก 3611)
          </DialogContentText>
          <br />
          <Button
            variant="outlined"
            size="small"
            onClick={() => {
              window.location.reload();
            }}
            color="primary"
            sx={{ fontSize: "1.25rem", padding: "3px 14px" }}
            autoFocus
          >
            TRY AGAIN
          </Button>
        </DialogContent>
      </Dialog>
    </ThemeProvider>
  );
};

export default InternalError;
