"use client";
import { useEffect } from "react";
import { forgetNewJob } from "@/lib/drafts";

/** 職缺建立成功、來到職缺頁後，把新增職缺的草稿清掉 */
export function ForgetDraft() {
  useEffect(() => forgetNewJob(), []);
  return null;
}
