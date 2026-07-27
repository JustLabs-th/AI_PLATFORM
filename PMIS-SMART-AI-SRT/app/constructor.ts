export class DateHelper {
  /** Month options */
  static monthOptions = [
    { value: "all", label: "ทั้งหมด" },
    { value: "01", label: "มกราคม" },
    { value: "02", label: "กุมภาพันธ์" },
    { value: "03", label: "มีนาคม" },
    { value: "04", label: "เมษายน" },
    { value: "05", label: "พฤษภาคม" },
    { value: "06", label: "มิถุนายน" },
    { value: "07", label: "กรกฎาคม" },
    { value: "08", label: "สิงหาคม" },
    { value: "09", label: "กันยายน" },
    { value: "10", label: "ตุลาคม" },
    { value: "11", label: "พฤศจิกายน" },
    { value: "12", label: "ธันวาคม" },
  ];

  /** Generate year options dynamically */
  static yearOptions(yearsBack = 10) {
    const currentYear = new Date().getFullYear();
    return [
      { value: "all", label: "ทั้งหมด" },
      ...Array.from({ length: yearsBack }, (_, i) => ({
        value: (currentYear - i).toString(),
        label: (currentYear - i + 543).toString(), // Thai Buddhist year
      })),
    ];
  }

  /** Get all month codes */
  static getAllMonthValues() {
    return this.monthOptions.map((m) => m.value).filter((v) => v);
  }

  /** Get all year codes */
  static getAllYearValues(yearsBack = 10) {
    return this.yearOptions(yearsBack)
      .map((y) => y.value)
      .filter((v) => v);
  }

  /** Format a date to DD MMM YYYY HH:mm (Thai) */
  static formatToThaiDateTime(date: Date | string) {
    const d = new Date(date);
    const day = d.getDate().toString().padStart(2, "0");
    const month = this.monthOptions[d.getMonth()]?.label || "";
    const year = d.getFullYear() + 543;
    const hours = d.getHours().toString().padStart(2, "0");
    const minutes = d.getMinutes().toString().padStart(2, "0");
    return `${day} ${month} ${year} ${hours}:${minutes}`;
  }
  static toLocalDateKeepTime(date: string | Date | undefined) {
    if (!date) return null;
    if (typeof date === "string") {
      // ลบ Z ออก เพื่อให้ JavaScript ไม่ตีความว่าเป็น UTC
      const localString = date.replace("Z", "");
      return new Date(localString);
    }
    return date;
  }
  static formatToISODateTime(date: Date | string | undefined) {
    if (!date) return "";
    let d: Date;
    if (date instanceof Date) {
      d = date;
    } else {
      const local = DateHelper.toLocalDateKeepTime(date);
      if (!local) return "";
      d = local;
    }
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
  
    return `${year}-${month}-${day} ${hh}:${mm}`;
  }
  
  /** Format a date to HH:mm */
  static formatToTimeHM(date?: string | null): string {
    if (!date) return "";

    // If it's already a Date object, convert to ISO first
    const iso =
      typeof date === "string" ? date : new Date(date as any).toISOString();

    const parts = iso.split("T");
    if (parts.length < 2) return "";

    // take "13:00:00.000Z" → split by ":" → join hours:minutes
    const time = parts[1].split(":");
    return `${time[0]}:${time[1]}`;
  }
}
