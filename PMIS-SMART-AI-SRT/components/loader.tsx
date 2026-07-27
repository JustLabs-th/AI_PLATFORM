import React from "react";
import { styled } from "@mui/material/styles";
import LinearProgress, { linearProgressClasses } from "@mui/material/LinearProgress";

const LoaderWrapper = styled("div")(({ theme }) => ({
  position: "fixed",
  top: 0,
  left: 0,
  zIndex: 2001,
  width: "100%",
  "& > * + *": {
    marginTop: theme.spacing(2),
  },
}));

const WhiteLinearProgress = styled(LinearProgress)(({ theme }) => ({
  [`&.${linearProgressClasses.colorPrimary}`]: {
    backgroundColor: "rgba(255,255,255,0.3)", // background bar remains light
  },
  [`& .${linearProgressClasses.bar}`]: {
    backgroundColor: theme.palette.mode === "dark" ? "#fff" : theme.palette.primary.main,
  },
}));

const Loader: React.FC = () => {
  return (
    <LoaderWrapper>
      <WhiteLinearProgress />
    </LoaderWrapper>
  );
};

export default Loader;
