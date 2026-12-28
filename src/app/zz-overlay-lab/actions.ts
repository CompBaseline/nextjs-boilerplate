"use server";
import { redirect } from "next/navigation";

export async function sendAndMove(to: string) {
  redirect(to);
}
