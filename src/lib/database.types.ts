// Hand-maintained types matching supabase/migrations/0001_init.sql.
// After you link a real project you can regenerate with:
//   supabase gen types typescript --linked > src/lib/database.types.ts

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type ApplicationStatus = "pending" | "done";
export type VisitStatus = "pending" | "done";
export type ProfileRole = "admin" | "user";
export type ApplicationFileStatus = "pending" | "ready";
export type GoogleDriveConnectionStatus = "disconnected" | "connected" | "error";

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          full_name: string | null;
          email: string | null;
          username: string | null;
          position: string | null;
          role: ProfileRole;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id: string;
          full_name?: string | null;
          email?: string | null;
          username?: string | null;
          position?: string | null;
          role?: ProfileRole;
          is_active?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          full_name?: string | null;
          email?: string | null;
          username?: string | null;
          position?: string | null;
          role?: ProfileRole;
          is_active?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };
      schools: {
        Row: {
          id: string;
          name: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      employees: {
        Row: {
          id: string;
          supervisor_id: string;
          name: string;
          position: string | null;
          email: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          supervisor_id: string;
          name: string;
          position?: string | null;
          email?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          supervisor_id?: string;
          name?: string;
          position?: string | null;
          email?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      managements: {
        Row: {
          id: string;
          supervisor_id: string;
          name: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          supervisor_id: string;
          name: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          supervisor_id?: string;
          name?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      applications: {
        Row: {
          id: string;
          supervisor_id: string;
          employee_id: string;
          management_id: string | null;
          management_name: string | null;
          student_name: string | null;
          student_cpr: string | null;
          school_name: string | null;
          content: string;
          application_date: string;
          feedback_text: string | null;
          feedback_date: string | null;
          created_at: string;
          updated_at: string;
          status: ApplicationStatus;
        };
        Insert: {
          id?: string;
          supervisor_id: string;
          employee_id: string;
          management_id?: string | null;
          management_name?: string | null;
          student_name?: string | null;
          student_cpr?: string | null;
          school_name?: string | null;
          content: string;
          application_date: string;
          feedback_text?: string | null;
          feedback_date?: string | null;
          created_at?: string;
          updated_at?: string;
          // `status` is a generated column — never inserted/updated directly.
        };
        Update: {
          id?: string;
          supervisor_id?: string;
          employee_id?: string;
          management_id?: string | null;
          management_name?: string | null;
          student_name?: string | null;
          student_cpr?: string | null;
          school_name?: string | null;
          content?: string;
          application_date?: string;
          feedback_text?: string | null;
          feedback_date?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      events: {
        Row: {
          id: string;
          supervisor_id: string;
          name: string;
          month: string | null;
          period: string | null;
          target_group: string | null;
          notes: string | null;
          employee_id: string | null;
          sort_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          supervisor_id: string;
          name: string;
          month?: string | null;
          period?: string | null;
          target_group?: string | null;
          notes?: string | null;
          employee_id?: string | null;
          sort_order?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          supervisor_id?: string;
          name?: string;
          month?: string | null;
          period?: string | null;
          target_group?: string | null;
          notes?: string | null;
          employee_id?: string | null;
          sort_order?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      visit_schedules: {
        Row: {
          id: string;
          supervisor_id: string;
          employee_id: string;
          school_name: string;
          visit_date: string | null;
          sort_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          supervisor_id: string;
          employee_id: string;
          school_name: string;
          visit_date?: string | null;
          sort_order?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          supervisor_id?: string;
          employee_id?: string;
          school_name?: string;
          visit_date?: string | null;
          sort_order?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      notices: {
        Row: {
          id: string;
          supervisor_id: string;
          notice_number: string;
          student_name: string;
          cpr: string | null;
          school_name: string | null;
          employee_id: string | null;
          problem_type: string | null;
          notice_date: string | null;
          received_date: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          supervisor_id: string;
          notice_number: string;
          student_name: string;
          cpr?: string | null;
          school_name?: string | null;
          employee_id?: string | null;
          problem_type?: string | null;
          notice_date?: string | null;
          received_date?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          supervisor_id?: string;
          notice_number?: string;
          student_name?: string;
          cpr?: string | null;
          school_name?: string | null;
          employee_id?: string | null;
          problem_type?: string | null;
          notice_date?: string | null;
          received_date?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      event_visits: {
        Row: {
          id: string;
          supervisor_id: string;
          event_id: string;
          employee_id: string;
          school_name: string;
          visit_date: string | null;
          attendance_count: number | null;
          status: VisitStatus;
          sort_order: number;
          source_schedule_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          supervisor_id: string;
          event_id: string;
          employee_id: string;
          school_name: string;
          visit_date?: string | null;
          attendance_count?: number | null;
          status?: VisitStatus;
          sort_order?: number;
          source_schedule_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          supervisor_id?: string;
          event_id?: string;
          employee_id?: string;
          school_name?: string;
          visit_date?: string | null;
          attendance_count?: number | null;
          status?: VisitStatus;
          sort_order?: number;
          source_schedule_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      incoming_cases: {
        Row: {
          id: string;
          supervisor_id: string;
          employee_id: string;
          management_id: string | null;
          management_name: string | null;
          school_name: string | null;
          student_name: string | null;
          student_cpr: string | null;
          case_number: string;
          case_date: string;
          notes: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          supervisor_id: string;
          employee_id: string;
          management_id?: string | null;
          management_name?: string | null;
          school_name?: string | null;
          student_name?: string | null;
          student_cpr?: string | null;
          case_number: string;
          case_date: string;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          supervisor_id?: string;
          employee_id?: string;
          management_id?: string | null;
          management_name?: string | null;
          school_name?: string | null;
          student_name?: string | null;
          student_cpr?: string | null;
          case_number?: string;
          case_date?: string;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      application_files: {
        Row: {
          id: string;
          supervisor_id: string;
          application_id: string;
          file_name: string;
          size_bytes: number;
          drive_file_id: string | null;
          status: ApplicationFileStatus;
          created_at: string;
        };
        Insert: {
          id?: string;
          supervisor_id: string;
          application_id: string;
          file_name: string;
          size_bytes?: number;
          created_at?: string;
          // drive_file_id / status: not writable by `authenticated` — see
          // migration 0011. Only service_role sets these (upload confirm).
        };
        Update: {
          id?: string;
          supervisor_id?: string;
          application_id?: string;
          file_name?: string;
          size_bytes?: number;
          drive_file_id?: string | null;
          status?: ApplicationFileStatus;
          created_at?: string;
        };
        Relationships: [];
      };
      google_drive_connection: {
        Row: {
          id: string;
          account_email: string | null;
          refresh_token_encrypted: string | null;
          status: GoogleDriveConnectionStatus;
          last_error: string | null;
          connected_at: string | null;
          updated_at: string;
        };
        Insert: {
          id?: string;
          account_email?: string | null;
          refresh_token_encrypted?: string | null;
          status?: GoogleDriveConnectionStatus;
          last_error?: string | null;
          connected_at?: string | null;
          updated_at?: string;
        };
        Update: {
          id?: string;
          account_email?: string | null;
          refresh_token_encrypted?: string | null;
          status?: GoogleDriveConnectionStatus;
          last_error?: string | null;
          connected_at?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      drive_folders: {
        Row: {
          key: string;
          drive_folder_id: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          key: string;
          drive_folder_id: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          key?: string;
          drive_folder_id?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}

// Convenience row aliases used across the app.
export type Profile = Database["public"]["Tables"]["profiles"]["Row"];
export type Employee = Database["public"]["Tables"]["employees"]["Row"];
export type Management = Database["public"]["Tables"]["managements"]["Row"];
export type Application = Database["public"]["Tables"]["applications"]["Row"];
export type Event = Database["public"]["Tables"]["events"]["Row"];
export type VisitSchedule = Database["public"]["Tables"]["visit_schedules"]["Row"];
export type EventVisit = Database["public"]["Tables"]["event_visits"]["Row"];
export type Notice = Database["public"]["Tables"]["notices"]["Row"];
export type IncomingCase =
  Database["public"]["Tables"]["incoming_cases"]["Row"];
export type School = Database["public"]["Tables"]["schools"]["Row"];
export type ApplicationFile =
  Database["public"]["Tables"]["application_files"]["Row"];
export type GoogleDriveConnection =
  Database["public"]["Tables"]["google_drive_connection"]["Row"];
export type DriveFolder = Database["public"]["Tables"]["drive_folders"]["Row"];
