"use client";
import React, { useState } from "react";
import {
  Box,
  Button,
  Chip,
  Collapse,
  Divider,
  Grid,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Typography,
  Alert,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { DateHelper } from "../../app/constructor";

// Type สำหรับ date filter
export interface DateFilter {
  day?: string;
  month: string;
  year: string;
}

interface FiltersPanelProps {
  dateFilter: DateFilter;
  setDateFilter: React.Dispatch<React.SetStateAction<DateFilter>>;
  searchQuery: string;
  setSearchQuery: React.Dispatch<React.SetStateAction<string>>;
  filteredCount?: number;
  totalCount?: number;
  children?: React.ReactNode;
  setPartCodeFilter?: React.Dispatch<React.SetStateAction<string | "all">>;
  day?: boolean;
}

export const FiltersPanel: React.FC<FiltersPanelProps> = ({
  dateFilter,
  setDateFilter,
  searchQuery,
  setSearchQuery,
  filteredCount = 0,
  totalCount = 0,
  setPartCodeFilter,
  children,
  day = false,
}) => {
  const theme = useTheme();
  const [showFilters, setShowFilters] = useState(false);

  const hasActiveFilters =
    (dateFilter.day && dateFilter.day !== "" && dateFilter.day !== "all") ||
    (dateFilter.month &&
      dateFilter.month !== "" &&
      dateFilter.month !== "all") ||
    (dateFilter.year && dateFilter.year !== "" && dateFilter.year !== "all") ||
    (searchQuery && searchQuery !== "");

  const handleDateFilterChange = (
    field: "day" | "month" | "year",
    value: string
  ) => {
    // ถ้าเปลี่ยนเดือนหรือปีเป็น "all" ให้ reset วันที่ด้วย
    if ((field === "month" || field === "year") && value === "all") {
      setDateFilter((prev) => ({ ...prev, [field]: value, day: "all" }));
    } else {
      setDateFilter((prev) => ({ ...prev, [field]: value }));
    }
  };

  const clearAllFilters = () => {
    setDateFilter({
      day: "all",
      month: "all",
      year: "all",
    });
    setPartCodeFilter?.("all");
    setSearchQuery("");
  };

  // แก้ไข: สร้าง options สำหรับวันที่ โดยเช็คเงื่อนไขให้ถูกต้อง
  const getDaysInMonth = () => {
    // ถ้ายังไม่ได้เลือกเดือนหรือปี ให้คืน 31 วัน
    if (
      !dateFilter.month ||
      dateFilter.month === "all" ||
      !dateFilter.year ||
      dateFilter.year === "all"
    ) {
      return 31;
    }

    try {
      const year = parseInt(dateFilter.year) - 543; // แปลง พ.ศ. เป็น ค.ศ.
      const month = parseInt(dateFilter.month);
      return new Date(year, month, 0).getDate();
    } catch (e) {
      return 31; // fallback
    }
  };

  const dayOptions = Array.from({ length: getDaysInMonth() }, (_, i) => {
    const day = (i + 1).toString().padStart(2, "0");
    return { value: day, label: day };
  });

  return (
    <Box mb={-1}>
      {/* Filter Toggle Button */}
      <Box
        display="flex"
        justifyContent="space-between"
        alignItems="center"
        mb={1}
      >
        <Button
          variant="text"
          size="small"
          onClick={() => setShowFilters(!showFilters)}
          sx={{ textTransform: "none" }}
        >
          ตัวกรอง
          {hasActiveFilters && (
            <Chip
              label={
                [
                  day && dateFilter.day && dateFilter.day !== "all" && "วัน",
                  dateFilter.month && dateFilter.month !== "all" && "เดือน",
                  dateFilter.year && dateFilter.year !== "all" && "ปี",
                ].filter(Boolean).length
              }
              size="small"
              color="primary"
              sx={{ ml: 1, height: 20 }}
            />
          )}
        </Button>

        {hasActiveFilters && (
          <Button
            variant="text"
            size="small"
            color="error"
            onClick={clearAllFilters}
            sx={{ textTransform: "none" }}
          >
            ล้างตัวกรองทั้งหมด
          </Button>
        )}
      </Box>
      {/* Collapsible Filter Section */}
      <Collapse in={showFilters}>
        <Box mb={2}>
          <Divider sx={{ mb: 2 }} />
          <Grid container spacing={2}>
            {/* Day Filter - แสดงเฉพาะเมื่อ day={true} */}
            {day && (
              <Grid
                size={{
                  xs: 12,
                  sm: 6,
                  md: children ? 2 : 2
                }}>
                <FormControl
                  fullWidth
                  size="small"
                  disabled={
                    dateFilter.month === "all" || dateFilter.year === "all"
                  }
                >
                  <InputLabel>วันที่</InputLabel>
                  <Select
                    value={dateFilter.day || "all"}
                    label="วันที่"
                    onChange={(e) =>
                      handleDateFilterChange("day", e.target.value)
                    }
                    sx={{ backgroundColor: theme.palette.background.paper }}
                  >
                    <MenuItem value="all">ทั้งหมด</MenuItem>
                    {dayOptions.map((day) => (
                      <MenuItem key={day.value} value={day.value}>
                        {day.label}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
                {(dateFilter.month === "all" || dateFilter.year === "all") && (
                  <Typography
                    variant="caption"
                    color="error.main"
                    sx={{ mt: 0.5, display: "block" }}
                  >
                    กรุณาเลือกเดือนและปีก่อน
                  </Typography>
                )}
              </Grid>
            )}

            {/* Month Filter */}
            <Grid
              size={{
                xs: 12,
                sm: 6,
                md: children ? 2 : day ? 2 : 3
              }}>
              <FormControl fullWidth size="small">
                <InputLabel>เดือน</InputLabel>
                <Select
                  value={dateFilter.month}
                  label="เดือน"
                  onChange={(e) =>
                    handleDateFilterChange("month", e.target.value)
                  }
                  sx={{ backgroundColor: theme.palette.background.paper }}
                >
                  {DateHelper.monthOptions.map((month) => (
                    <MenuItem key={month.value} value={month.value}>
                      {month.label}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>

            {/* Year Filter */}
            <Grid
              size={{
                xs: 12,
                sm: 6,
                md: children ? 2 : day ? 2 : 3
              }}>
              <FormControl fullWidth size="small">
                <InputLabel>ปี พ.ศ.</InputLabel>
                <Select
                  value={dateFilter.year}
                  label="ปี พ.ศ."
                  onChange={(e) =>
                    handleDateFilterChange("year", e.target.value)
                  }
                  sx={{ backgroundColor: theme.palette.background.paper }}
                >
                  {DateHelper.yearOptions().map((year) => (
                    <MenuItem key={year.value} value={year.value}>
                      {year.label}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>

            {/* Children (เช่น Part Code Filter) */}
            {children && (
              <Grid
                size={{
                  xs: 12,
                  sm: 6,
                  md: 2
                }}>
                {children}
              </Grid>
            )}

            {/* Alert Status */}
            <Grid
              size={{
                xs: 12,
                sm: 12,
                md: day ? (children ? 4 : 6) : children ? 6 : 6
              }}>
              <Alert
                severity={hasActiveFilters ? "info" : "success"}
                variant="outlined"
                sx={{
                  py: 0,
                  px: 1.5,
                  minHeight: 39,
                  display: "flex",
                  alignItems: "center",
                  borderRadius: 1,
                  "& .MuiAlert-message": {
                    padding: 0,
                  },
                }}
              >
                <Typography variant="body2" color="textSecondary">
                  แสดงผล: {filteredCount} รายการ
                  {hasActiveFilters && ` (กรองจากทั้งหมด ${totalCount} รายการ)`}
                </Typography>
              </Alert>
            </Grid>
          </Grid>
        </Box>
      </Collapse>
    </Box>
  );
};
