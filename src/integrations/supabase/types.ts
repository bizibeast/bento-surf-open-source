export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5";
  };
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: {
        Args: {
          extensions?: Json;
          operationName?: string;
          query?: string;
          variables?: Json;
        };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      content_agent_messages: {
        Row: {
          content: string;
          created_at: string;
          expires_at: string;
          id: string;
          payload: Json;
          role: string;
          thread_id: string;
          user_id: string;
        };
        Insert: {
          content?: string;
          created_at?: string;
          expires_at?: string;
          id?: string;
          payload?: Json;
          role: string;
          thread_id: string;
          user_id: string;
        };
        Update: {
          content?: string;
          created_at?: string;
          expires_at?: string;
          id?: string;
          payload?: Json;
          role?: string;
          thread_id?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      content_agent_threads: {
        Row: {
          created_at: string;
          id: string;
          last_message_at: string;
          title: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          last_message_at?: string;
          title?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          last_message_at?: string;
          title?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      content_routine_runs: {
        Row: {
          attempts: number;
          completed_at: string | null;
          created_at: string;
          error_message: string | null;
          id: string;
          lease_expires_at: string | null;
          result_count: number;
          routine_id: string;
          scheduled_for: string;
          started_at: string | null;
          status: string;
          user_id: string;
        };
        Insert: {
          attempts?: number;
          completed_at?: string | null;
          created_at?: string;
          error_message?: string | null;
          id?: string;
          lease_expires_at?: string | null;
          result_count?: number;
          routine_id: string;
          scheduled_for: string;
          started_at?: string | null;
          status?: string;
          user_id: string;
        };
        Update: {
          attempts?: number;
          completed_at?: string | null;
          created_at?: string;
          error_message?: string | null;
          id?: string;
          lease_expires_at?: string | null;
          result_count?: number;
          routine_id?: string;
          scheduled_for?: string;
          started_at?: string | null;
          status?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      content_routines: {
        Row: {
          created_at: string;
          enabled: boolean;
          id: string;
          last_run_at: string | null;
          next_run_at: string | null;
          platforms: string[];
          schedule: Json;
          template: string;
          timezone: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          enabled?: boolean;
          id?: string;
          last_run_at?: string | null;
          next_run_at?: string | null;
          platforms?: string[];
          schedule?: Json;
          template: string;
          timezone?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          enabled?: boolean;
          id?: string;
          last_run_at?: string | null;
          next_run_at?: string | null;
          platforms?: string[];
          schedule?: Json;
          template?: string;
          timezone?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      content_trend_briefs: {
        Row: {
          brief_date: string;
          created_at: string;
          expires_at: string;
          fetched_at: string;
          id: string;
          items: Json;
          language: string;
          niche_key: string;
          region: string;
          updated_at: string;
          warnings: string[];
        };
        Insert: {
          brief_date: string;
          created_at?: string;
          expires_at?: string;
          fetched_at?: string;
          id?: string;
          items?: Json;
          language: string;
          niche_key: string;
          region: string;
          updated_at?: string;
          warnings?: string[];
        };
        Update: {
          brief_date?: string;
          created_at?: string;
          expires_at?: string;
          fetched_at?: string;
          id?: string;
          items?: Json;
          language?: string;
          niche_key?: string;
          region?: string;
          updated_at?: string;
          warnings?: string[];
        };
        Relationships: [];
      };
      content_connection_states: {
        Row: {
          created_at: string;
          expires_at: string;
          metadata: Json;
          provider: string;
          state: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          expires_at?: string;
          metadata?: Json;
          provider: string;
          state?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          expires_at?: string;
          metadata?: Json;
          provider?: string;
          state?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      content_connections: {
        Row: {
          access_token_ciphertext: string | null;
          created_at: string;
          display_name: string | null;
          external_account_id: string;
          id: string;
          last_attempt_at: string | null;
          last_error: string | null;
          last_success_at: string | null;
          metadata: Json;
          provider: string;
          refresh_token_ciphertext: string | null;
          scopes: string[];
          selected_resources: Json;
          status: string;
          sync_cursor: string | null;
          token_expires_at: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          access_token_ciphertext?: string | null;
          created_at?: string;
          display_name?: string | null;
          external_account_id: string;
          id?: string;
          last_attempt_at?: string | null;
          last_error?: string | null;
          last_success_at?: string | null;
          metadata?: Json;
          provider: string;
          refresh_token_ciphertext?: string | null;
          scopes?: string[];
          selected_resources?: Json;
          status?: string;
          sync_cursor?: string | null;
          token_expires_at?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          access_token_ciphertext?: string | null;
          created_at?: string;
          display_name?: string | null;
          external_account_id?: string;
          id?: string;
          last_attempt_at?: string | null;
          last_error?: string | null;
          last_success_at?: string | null;
          metadata?: Json;
          provider?: string;
          refresh_token_ciphertext?: string | null;
          scopes?: string[];
          selected_resources?: Json;
          status?: string;
          sync_cursor?: string | null;
          token_expires_at?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      content_source_records: {
        Row: {
          body: string;
          canonical_source_url: string | null;
          connection_id: string;
          content_hash: string;
          created_at: string;
          deleted_at: string | null;
          external_item_id: string;
          id: string;
          metadata: Json;
          occurred_at: string | null;
          provider: string;
          record_type: string;
          retrieved_at: string;
          title: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          body?: string;
          canonical_source_url?: string | null;
          connection_id: string;
          content_hash: string;
          created_at?: string;
          deleted_at?: string | null;
          external_item_id: string;
          id?: string;
          metadata?: Json;
          occurred_at?: string | null;
          provider: string;
          record_type: string;
          retrieved_at?: string;
          title: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          body?: string;
          canonical_source_url?: string | null;
          connection_id?: string;
          content_hash?: string;
          created_at?: string;
          deleted_at?: string | null;
          external_item_id?: string;
          id?: string;
          metadata?: Json;
          occurred_at?: string | null;
          provider?: string;
          record_type?: string;
          retrieved_at?: string;
          title?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      telegram_actions: {
        Row: {
          action_type: string;
          connection_id: string;
          consumed_at: string | null;
          created_at: string;
          expires_at: string;
          id: string;
          payload: Json;
          user_id: string;
        };
        Insert: {
          action_type: string;
          connection_id: string;
          consumed_at?: string | null;
          created_at?: string;
          expires_at?: string;
          id?: string;
          payload: Json;
          user_id: string;
        };
        Update: {
          action_type?: string;
          connection_id?: string;
          consumed_at?: string | null;
          created_at?: string;
          expires_at?: string;
          id?: string;
          payload?: Json;
          user_id?: string;
        };
        Relationships: [];
      };
      telegram_update_receipts: {
        Row: {
          attempts: number;
          created_at: string;
          error_message: string | null;
          expires_at: string;
          lease_expires_at: string | null;
          payload: Json;
          status: string;
          update_id: number;
          updated_at: string;
        };
        Insert: {
          attempts?: number;
          created_at?: string;
          error_message?: string | null;
          expires_at?: string;
          lease_expires_at?: string | null;
          payload: Json;
          status?: string;
          update_id: number;
          updated_at?: string;
        };
        Update: {
          attempts?: number;
          created_at?: string;
          error_message?: string | null;
          expires_at?: string;
          lease_expires_at?: string | null;
          payload?: Json;
          status?: string;
          update_id?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      creator_brain_items: {
        Row: {
          content: string;
          created_at: string;
          id: string;
          kind: string;
          locked: boolean;
          provenance: string;
          source_ref: string | null;
          source_url: string | null;
          status: string;
          title: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          content: string;
          created_at?: string;
          id?: string;
          kind: string;
          locked?: boolean;
          provenance: string;
          source_ref?: string | null;
          source_url?: string | null;
          status?: string;
          title: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          content?: string;
          created_at?: string;
          id?: string;
          kind?: string;
          locked?: boolean;
          provenance?: string;
          source_ref?: string | null;
          source_url?: string | null;
          status?: string;
          title?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      creator_content_profiles: {
        Row: {
          created_at: string;
          goal: string;
          language: string;
          niche_keywords: string[];
          platform_frequencies: Json;
          region: string;
          timezone: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          goal?: string;
          language?: string;
          niche_keywords?: string[];
          platform_frequencies?: Json;
          region?: string;
          timezone?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          goal?: string;
          language?: string;
          niche_keywords?: string[];
          platform_frequencies?: Json;
          region?: string;
          timezone?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      creator_content_recommendations: {
        Row: {
          angles: Json;
          content_insight_id: string | null;
          created_at: string;
          feedback: string;
          fingerprint: string;
          id: string;
          kind: string;
          metadata: Json;
          metric_name: string | null;
          metric_value: number | null;
          outlier_score: number | null;
          reason: string;
          source_name: string | null;
          source_published_at: string | null;
          source_retrieved_at: string | null;
          source_url: string | null;
          summary: string;
          title: string;
          trend_brief_id: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          angles?: Json;
          content_insight_id?: string | null;
          created_at?: string;
          feedback?: string;
          fingerprint: string;
          id?: string;
          kind: string;
          metadata?: Json;
          metric_name?: string | null;
          metric_value?: number | null;
          outlier_score?: number | null;
          reason?: string;
          source_name?: string | null;
          source_published_at?: string | null;
          source_retrieved_at?: string | null;
          source_url?: string | null;
          summary?: string;
          title: string;
          trend_brief_id?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          angles?: Json;
          content_insight_id?: string | null;
          created_at?: string;
          feedback?: string;
          fingerprint?: string;
          id?: string;
          kind?: string;
          metadata?: Json;
          metric_name?: string | null;
          metric_value?: number | null;
          outlier_score?: number | null;
          reason?: string;
          source_name?: string | null;
          source_published_at?: string | null;
          source_retrieved_at?: string | null;
          source_url?: string | null;
          summary?: string;
          title?: string;
          trend_brief_id?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      audience_campaigns: {
        Row: {
          body_markdown: string;
          content: Json;
          created_at: string;
          creator_id: string;
          id: string;
          kind: string;
          list_id: string | null;
          name: string;
          preview_text: string;
          publication_id: string | null;
          public_slug: string | null;
          published_at: string | null;
          scheduled_at: string | null;
          sender_postal_address: string | null;
          sent_at: string | null;
          status: string;
          subject: string;
          template_id: string | null;
          updated_at: string;
          web_visibility: string;
        };
        Insert: {
          body_markdown: string;
          content?: Json;
          created_at?: string;
          creator_id: string;
          id?: string;
          kind?: string;
          list_id?: string | null;
          name: string;
          preview_text?: string;
          publication_id?: string | null;
          public_slug?: string | null;
          published_at?: string | null;
          scheduled_at?: string | null;
          sender_postal_address?: string | null;
          sent_at?: string | null;
          status?: string;
          subject: string;
          template_id?: string | null;
          updated_at?: string;
          web_visibility?: string;
        };
        Update: {
          body_markdown?: string;
          content?: Json;
          created_at?: string;
          creator_id?: string;
          id?: string;
          kind?: string;
          list_id?: string | null;
          name?: string;
          preview_text?: string;
          publication_id?: string | null;
          public_slug?: string | null;
          published_at?: string | null;
          scheduled_at?: string | null;
          sender_postal_address?: string | null;
          sent_at?: string | null;
          status?: string;
          subject?: string;
          template_id?: string | null;
          updated_at?: string;
          web_visibility?: string;
        };
        Relationships: [
          {
            foreignKeyName: "audience_campaigns_list_id_fkey";
            columns: ["list_id"];
            isOneToOne: false;
            referencedRelation: "audience_lists";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "audience_campaigns_publication_id_fkey";
            columns: ["publication_id"];
            isOneToOne: false;
            referencedRelation: "newsletter_publications";
            referencedColumns: ["id"];
          },
        ];
      };
      audience_lists: {
        Row: {
          created_at: string;
          creator_id: string;
          description: string;
          id: string;
          name: string;
          publication_id: string | null;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          creator_id: string;
          description?: string;
          id?: string;
          name: string;
          publication_id?: string | null;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          creator_id?: string;
          description?: string;
          id?: string;
          name?: string;
          publication_id?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "audience_lists_publication_id_fkey";
            columns: ["publication_id"];
            isOneToOne: false;
            referencedRelation: "newsletter_publications";
            referencedColumns: ["id"];
          },
        ];
      };
      benny_ai_provider_defaults: {
        Row: {
          owner_id: string;
          provider_id: string;
          workspace_id: string;
        };
        Insert: {
          owner_id: string;
          provider_id: string;
          workspace_id: string;
        };
        Update: {
          owner_id?: string;
          provider_id?: string;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "benny_ai_provider_defaults_workspace_id_owner_id_provider_id_fkey";
            columns: ["workspace_id", "owner_id", "provider_id"];
            isOneToOne: false;
            referencedRelation: "benny_ai_providers";
            referencedColumns: ["workspace_id", "owner_id", "id"];
          },
        ];
      };
      benny_ai_providers: {
        Row: {
          additional_models: string[];
          base_url: string | null;
          provider_kind: "openrouter" | "openai" | "compatible";
          created_at: string;
          encrypted_api_key: string;
          id: string;
          model: string;
          name: string;
          owner_id: string;
          workspace_id: string;
        };
        Insert: {
          additional_models?: string[];
          base_url?: string | null;
          provider_kind?: "openrouter" | "openai" | "compatible";
          created_at?: string;
          encrypted_api_key: string;
          id?: string;
          model: string;
          name: string;
          owner_id: string;
          workspace_id: string;
        };
        Update: {
          additional_models?: string[];
          base_url?: string | null;
          provider_kind?: "openrouter" | "openai" | "compatible";
          created_at?: string;
          encrypted_api_key?: string;
          id?: string;
          model?: string;
          name?: string;
          owner_id?: string;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "benny_ai_providers_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      benny_search_credentials: {
        Row: {
          encrypted_api_key: string;
          owner_id: string;
          workspace_id: string;
        };
        Insert: {
          encrypted_api_key: string;
          owner_id: string;
          workspace_id: string;
        };
        Update: {
          encrypted_api_key?: string;
          owner_id?: string;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "benny_search_credentials_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      billing_events: {
        Row: {
          attempts: number;
          created_at: string;
          error_message: string | null;
          event_type: string;
          id: string;
          occurred_at: string | null;
          payload: Json;
          processed_at: string | null;
          status: string;
          updated_at: string;
          user_id: string | null;
          webhook_id: string;
        };
        Insert: {
          attempts?: number;
          created_at?: string;
          error_message?: string | null;
          event_type: string;
          id?: string;
          occurred_at?: string | null;
          payload: Json;
          processed_at?: string | null;
          status?: string;
          updated_at?: string;
          user_id?: string | null;
          webhook_id: string;
        };
        Update: {
          attempts?: number;
          created_at?: string;
          error_message?: string | null;
          event_type?: string;
          id?: string;
          occurred_at?: string | null;
          payload?: Json;
          processed_at?: string | null;
          status?: string;
          updated_at?: string;
          user_id?: string | null;
          webhook_id?: string;
        };
        Relationships: [];
      };
      complimentary_plan_grants: {
        Row: {
          granted_at: string;
          granted_by: string | null;
          id: string;
          plan_id: string;
          expires_at: string;
          revoked_at: string | null;
          status: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          granted_at?: string;
          granted_by?: string | null;
          id?: string;
          plan_id: string;
          expires_at?: string;
          revoked_at?: string | null;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          granted_at?: string;
          granted_by?: string | null;
          id?: string;
          plan_id?: string;
          expires_at?: string;
          revoked_at?: string | null;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      block_clicks: {
        Row: {
          block_id: string;
          browser: string | null;
          city: string | null;
          country: string | null;
          created_at: string;
          device: string | null;
          event_id: string | null;
          id: string;
          referrer: string | null;
          source: string | null;
          user_agent: string | null;
          user_id: string;
          visitor_hash: string | null;
        };
        Insert: {
          block_id: string;
          browser?: string | null;
          city?: string | null;
          country?: string | null;
          created_at?: string;
          device?: string | null;
          event_id?: string | null;
          id?: string;
          referrer?: string | null;
          source?: string | null;
          user_agent?: string | null;
          user_id: string;
          visitor_hash?: string | null;
        };
        Update: {
          block_id?: string;
          browser?: string | null;
          city?: string | null;
          country?: string | null;
          created_at?: string;
          device?: string | null;
          event_id?: string | null;
          id?: string;
          referrer?: string | null;
          source?: string | null;
          user_agent?: string | null;
          user_id?: string;
          visitor_hash?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "block_clicks_block_id_fkey";
            columns: ["block_id"];
            isOneToOne: false;
            referencedRelation: "blocks";
            referencedColumns: ["id"];
          },
        ];
      };
      blocks: {
        Row: {
          content: Json;
          cover_url: string | null;
          created_at: string;
          h: number;
          id: string;
          page_id: string | null;
          position: number;
          type: Database["public"]["Enums"]["block_type"];
          updated_at: string;
          user_id: string;
          w: number;
          x: number;
          y: number;
        };
        Insert: {
          content?: Json;
          cover_url?: string | null;
          created_at?: string;
          h?: number;
          id?: string;
          page_id?: string | null;
          position?: number;
          type: Database["public"]["Enums"]["block_type"];
          updated_at?: string;
          user_id: string;
          w?: number;
          x?: number;
          y?: number;
        };
        Update: {
          content?: Json;
          cover_url?: string | null;
          created_at?: string;
          h?: number;
          id?: string;
          page_id?: string | null;
          position?: number;
          type?: Database["public"]["Enums"]["block_type"];
          updated_at?: string;
          user_id?: string;
          w?: number;
          x?: number;
          y?: number;
        };
        Relationships: [
          {
            foreignKeyName: "blocks_page_id_fkey";
            columns: ["page_id"];
            isOneToOne: false;
            referencedRelation: "pages";
            referencedColumns: ["id"];
          },
        ];
      };
      commerce_access_grants: {
        Row: {
          buyer_email: string;
          community_last_read_at: string | null;
          community_notifications_enabled: boolean;
          community_role: string;
          created_at: string;
          creator_id: string;
          delivery_snapshot: Json;
          dispute_suspended_at: string | null;
          expires_at: string | null;
          id: string;
          last_accessed_at: string | null;
          member_avatar_key: string | null;
          member_avatar_upload_key: string | null;
          member_avatar_upload_url: string | null;
          member_avatar_url: string | null;
          member_name: string | null;
          order_id: string | null;
          product_id: string;
          source: string;
          status: Database["public"]["Enums"]["commerce_access_status"];
          token_hash: string;
          updated_at: string;
        };
        Insert: {
          buyer_email: string;
          community_last_read_at?: string | null;
          community_notifications_enabled?: boolean;
          community_role?: string;
          created_at?: string;
          creator_id: string;
          delivery_snapshot?: Json;
          dispute_suspended_at?: string | null;
          expires_at?: string | null;
          id?: string;
          last_accessed_at?: string | null;
          member_avatar_key?: string | null;
          member_avatar_upload_key?: string | null;
          member_avatar_upload_url?: string | null;
          member_avatar_url?: string | null;
          member_name?: string | null;
          order_id?: string | null;
          product_id: string;
          source?: string;
          status?: Database["public"]["Enums"]["commerce_access_status"];
          token_hash: string;
          updated_at?: string;
        };
        Update: {
          buyer_email?: string;
          community_last_read_at?: string | null;
          community_notifications_enabled?: boolean;
          community_role?: string;
          created_at?: string;
          creator_id?: string;
          delivery_snapshot?: Json;
          dispute_suspended_at?: string | null;
          expires_at?: string | null;
          id?: string;
          last_accessed_at?: string | null;
          member_avatar_key?: string | null;
          member_avatar_upload_key?: string | null;
          member_avatar_upload_url?: string | null;
          member_avatar_url?: string | null;
          member_name?: string | null;
          order_id?: string | null;
          product_id?: string;
          source?: string;
          status?: Database["public"]["Enums"]["commerce_access_status"];
          token_hash?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "commerce_access_grants_creator_id_workspace_fkey";
            columns: ["creator_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "commerce_access_grants_creator_id_workspace_fkey";
            columns: ["creator_id"];
            isOneToOne: false;
            referencedRelation: "sitemap_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "commerce_access_grants_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: false;
            referencedRelation: "commerce_orders";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "commerce_access_grants_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "commerce_products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "commerce_access_grants_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "sitemap_products";
            referencedColumns: ["id"];
          },
        ];
      };
      commerce_affiliate_clicks: {
        Row: {
          created_at: string;
          creator_id: string;
          id: string;
          product_id: string;
          referrer: string | null;
          user_agent: string | null;
          visitor_hash: string | null;
        };
        Insert: {
          created_at?: string;
          creator_id: string;
          id?: string;
          product_id: string;
          referrer?: string | null;
          user_agent?: string | null;
          visitor_hash?: string | null;
        };
        Update: {
          created_at?: string;
          creator_id?: string;
          id?: string;
          product_id?: string;
          referrer?: string | null;
          user_agent?: string | null;
          visitor_hash?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "commerce_affiliate_clicks_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "commerce_products";
            referencedColumns: ["id"];
          },
        ];
      };
      commerce_bookings: {
        Row: {
          buyer_email: string;
          buyer_name: string | null;
          created_at: string;
          creator_id: string;
          ends_at: string;
          id: string;
          meeting_url: string | null;
          notes: string | null;
          order_id: string | null;
          product_id: string;
          starts_at: string;
          status: string;
          timezone: string;
          updated_at: string;
        };
        Insert: {
          buyer_email: string;
          buyer_name?: string | null;
          created_at?: string;
          creator_id: string;
          ends_at: string;
          id?: string;
          meeting_url?: string | null;
          notes?: string | null;
          order_id?: string | null;
          product_id: string;
          starts_at: string;
          status?: string;
          timezone: string;
          updated_at?: string;
        };
        Update: {
          buyer_email?: string;
          buyer_name?: string | null;
          created_at?: string;
          creator_id?: string;
          ends_at?: string;
          id?: string;
          meeting_url?: string | null;
          notes?: string | null;
          order_id?: string | null;
          product_id?: string;
          starts_at?: string;
          status?: string;
          timezone?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "commerce_bookings_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: false;
            referencedRelation: "commerce_orders";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "commerce_bookings_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "commerce_products";
            referencedColumns: ["id"];
          },
        ];
      };
      commerce_community_comments: {
        Row: {
          access_grant_id: string | null;
          author_kind: string;
          author_name: string;
          body: string;
          created_at: string;
          creator_id: string;
          id: string;
          post_id: string;
          product_id: string;
          updated_at: string;
        };
        Insert: {
          access_grant_id?: string | null;
          author_kind: string;
          author_name: string;
          body: string;
          created_at?: string;
          creator_id: string;
          id?: string;
          post_id: string;
          product_id: string;
          updated_at?: string;
        };
        Update: {
          access_grant_id?: string | null;
          author_kind?: string;
          author_name?: string;
          body?: string;
          created_at?: string;
          creator_id?: string;
          id?: string;
          post_id?: string;
          product_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "commerce_community_comments_access_grant_id_fkey";
            columns: ["access_grant_id"];
            isOneToOne: false;
            referencedRelation: "commerce_access_grants";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "commerce_community_comments_post_id_fkey";
            columns: ["post_id"];
            isOneToOne: false;
            referencedRelation: "commerce_community_posts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "commerce_community_comments_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "commerce_products";
            referencedColumns: ["id"];
          },
        ];
      };
      commerce_community_posts: {
        Row: {
          access_grant_id: string | null;
          author_kind: string;
          author_name: string;
          body: string;
          channel_id: string;
          created_at: string;
          creator_id: string;
          id: string;
          is_pinned: boolean;
          moderated_at: string | null;
          moderated_by: string | null;
          moderation_reason: string | null;
          moderation_status: string;
          product_id: string;
          resources: Json;
          updated_at: string;
        };
        Insert: {
          access_grant_id?: string | null;
          author_kind: string;
          author_name: string;
          body: string;
          channel_id: string;
          created_at?: string;
          creator_id: string;
          id?: string;
          is_pinned?: boolean;
          moderated_at?: string | null;
          moderated_by?: string | null;
          moderation_reason?: string | null;
          moderation_status?: string;
          product_id: string;
          resources?: Json;
          updated_at?: string;
        };
        Update: {
          access_grant_id?: string | null;
          author_kind?: string;
          author_name?: string;
          body?: string;
          channel_id?: string;
          created_at?: string;
          creator_id?: string;
          id?: string;
          is_pinned?: boolean;
          moderated_at?: string | null;
          moderated_by?: string | null;
          moderation_reason?: string | null;
          moderation_status?: string;
          product_id?: string;
          resources?: Json;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "commerce_community_posts_access_grant_id_fkey";
            columns: ["access_grant_id"];
            isOneToOne: false;
            referencedRelation: "commerce_access_grants";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "commerce_community_posts_channel_scope_fk";
            columns: ["channel_id", "product_id", "creator_id"];
            isOneToOne: false;
            referencedRelation: "commerce_community_channels";
            referencedColumns: ["id", "product_id", "creator_id"];
          },
          {
            foreignKeyName: "commerce_community_posts_creator_id_workspace_fkey";
            columns: ["creator_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "commerce_community_posts_creator_id_workspace_fkey";
            columns: ["creator_id"];
            isOneToOne: false;
            referencedRelation: "sitemap_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "commerce_community_posts_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "commerce_products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "commerce_community_posts_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "sitemap_products";
            referencedColumns: ["id"];
          },
        ];
      };
      commerce_course_lessons: {
        Row: {
          content: Json;
          content_type: string;
          created_at: string;
          creator_id: string;
          id: string;
          is_preview: boolean;
          module_title: string;
          position: number;
          product_id: string;
          summary: string;
          title: string;
          updated_at: string;
        };
        Insert: {
          content?: Json;
          content_type?: string;
          created_at?: string;
          creator_id: string;
          id?: string;
          is_preview?: boolean;
          module_title?: string;
          position?: number;
          product_id: string;
          summary?: string;
          title: string;
          updated_at?: string;
        };
        Update: {
          content?: Json;
          content_type?: string;
          created_at?: string;
          creator_id?: string;
          id?: string;
          is_preview?: boolean;
          module_title?: string;
          position?: number;
          product_id?: string;
          summary?: string;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "commerce_course_lessons_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "commerce_products";
            referencedColumns: ["id"];
          },
        ];
      };
      commerce_leads: {
        Row: {
          answers: Json;
          created_at: string;
          creator_id: string;
          email: string;
          id: string;
          name: string | null;
          product_id: string;
          source: string | null;
        };
        Insert: {
          answers?: Json;
          created_at?: string;
          creator_id: string;
          email: string;
          id?: string;
          name?: string | null;
          product_id: string;
          source?: string | null;
        };
        Update: {
          answers?: Json;
          created_at?: string;
          creator_id?: string;
          email?: string;
          id?: string;
          name?: string | null;
          product_id?: string;
          source?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "commerce_leads_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "commerce_products";
            referencedColumns: ["id"];
          },
        ];
      };
      commerce_orders: {
        Row: {
          attribution: Json;
          buyer_email: string;
          buyer_name: string | null;
          created_at: string;
          creator_id: string | null;
          currency: string;
          dispute_id: string | null;
          dispute_opened_at: string | null;
          dispute_reason: string | null;
          dispute_resolved_at: string | null;
          dispute_status: string | null;
          disputed_amount: number;
          gross_amount: number;
          id: string;
          metadata: Json;
          net_amount: number;
          paid_at: string | null;
          platform_fee_amount: number;
          platform_fee_bps: number;
          pre_dispute_status: Database["public"]["Enums"]["commerce_order_status"] | null;
          processor_fee_amount: number;
          product_id: string | null;
          provider: string;
          provider_checkout_id: string | null;
          provider_payment_id: string | null;
          provider_subscription_id: string | null;
          refunded_amount: number;
          status: Database["public"]["Enums"]["commerce_order_status"];
          tax_amount: number;
          updated_at: string;
        };
        Insert: {
          attribution?: Json;
          buyer_email: string;
          buyer_name?: string | null;
          created_at?: string;
          creator_id?: string | null;
          currency: string;
          dispute_id?: string | null;
          dispute_opened_at?: string | null;
          dispute_reason?: string | null;
          dispute_resolved_at?: string | null;
          dispute_status?: string | null;
          disputed_amount?: number;
          gross_amount?: number;
          id?: string;
          metadata?: Json;
          net_amount?: number;
          paid_at?: string | null;
          platform_fee_amount?: number;
          platform_fee_bps?: number;
          pre_dispute_status?: Database["public"]["Enums"]["commerce_order_status"] | null;
          processor_fee_amount?: number;
          product_id?: string | null;
          provider: string;
          provider_checkout_id?: string | null;
          provider_payment_id?: string | null;
          provider_subscription_id?: string | null;
          refunded_amount?: number;
          status?: Database["public"]["Enums"]["commerce_order_status"];
          tax_amount?: number;
          updated_at?: string;
        };
        Update: {
          attribution?: Json;
          buyer_email?: string;
          buyer_name?: string | null;
          created_at?: string;
          creator_id?: string | null;
          currency?: string;
          dispute_id?: string | null;
          dispute_opened_at?: string | null;
          dispute_reason?: string | null;
          dispute_resolved_at?: string | null;
          dispute_status?: string | null;
          disputed_amount?: number;
          gross_amount?: number;
          id?: string;
          metadata?: Json;
          net_amount?: number;
          paid_at?: string | null;
          platform_fee_amount?: number;
          platform_fee_bps?: number;
          pre_dispute_status?: Database["public"]["Enums"]["commerce_order_status"] | null;
          processor_fee_amount?: number;
          product_id?: string | null;
          provider?: string;
          provider_checkout_id?: string | null;
          provider_payment_id?: string | null;
          provider_subscription_id?: string | null;
          refunded_amount?: number;
          status?: Database["public"]["Enums"]["commerce_order_status"];
          tax_amount?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "commerce_orders_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "commerce_products";
            referencedColumns: ["id"];
          },
        ];
      };
      commerce_products: {
        Row: {
          billing_interval: string | null;
          cover_url: string | null;
          created_at: string;
          creator_id: string;
          cta_label: string;
          currency: string;
          description: string;
          gallery_urls: Json;
          id: string;
          inventory_limit: number | null;
          kind: Database["public"]["Enums"]["commerce_product_kind"];
          noindex: boolean;
          price_amount: number;
          pricing_type: Database["public"]["Enums"]["commerce_pricing_type"];
          provider_price_id: string | null;
          provider_product_id: string | null;
          published_at: string | null;
          sales_count: number;
          settings: Json;
          slug: string;
          public_slug: string;
          status: Database["public"]["Enums"]["commerce_product_status"];
          subtitle: string;
          title: string;
          updated_at: string;
        };
        Insert: {
          billing_interval?: string | null;
          cover_url?: string | null;
          created_at?: string;
          creator_id: string;
          cta_label?: string;
          currency?: string;
          description?: string;
          gallery_urls?: Json;
          id?: string;
          inventory_limit?: number | null;
          kind: Database["public"]["Enums"]["commerce_product_kind"];
          noindex?: boolean;
          price_amount?: number;
          pricing_type?: Database["public"]["Enums"]["commerce_pricing_type"];
          provider_price_id?: string | null;
          provider_product_id?: string | null;
          published_at?: string | null;
          sales_count?: number;
          settings?: Json;
          slug: string;
          public_slug: string;
          status?: Database["public"]["Enums"]["commerce_product_status"];
          subtitle?: string;
          title: string;
          updated_at?: string;
        };
        Update: {
          billing_interval?: string | null;
          cover_url?: string | null;
          created_at?: string;
          creator_id?: string;
          cta_label?: string;
          currency?: string;
          description?: string;
          gallery_urls?: Json;
          id?: string;
          inventory_limit?: number | null;
          kind?: Database["public"]["Enums"]["commerce_product_kind"];
          noindex?: boolean;
          price_amount?: number;
          pricing_type?: Database["public"]["Enums"]["commerce_pricing_type"];
          provider_price_id?: string | null;
          provider_product_id?: string | null;
          published_at?: string | null;
          sales_count?: number;
          settings?: Json;
          slug?: string;
          public_slug?: string;
          status?: Database["public"]["Enums"]["commerce_product_status"];
          subtitle?: string;
          title?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      newsletter_publications: {
        Row: {
          accent_color: string | null;
          cover_url: string | null;
          created_at: string;
          creator_id: string;
          default_template_id: string;
          description: string;
          id: string;
          is_default: boolean;
          logo_url: string | null;
          paid_product_id: string | null;
          postal_address: string;
          published_at: string | null;
          reply_to_email: string | null;
          sender_name: string;
          slug: string;
          status: string;
          title: string;
          updated_at: string;
        };
        Insert: {
          accent_color?: string | null;
          cover_url?: string | null;
          created_at?: string;
          creator_id: string;
          default_template_id?: string;
          description?: string;
          id?: string;
          is_default?: boolean;
          logo_url?: string | null;
          paid_product_id?: string | null;
          postal_address: string;
          published_at?: string | null;
          reply_to_email?: string | null;
          sender_name: string;
          slug: string;
          status?: string;
          title: string;
          updated_at?: string;
        };
        Update: {
          accent_color?: string | null;
          cover_url?: string | null;
          created_at?: string;
          creator_id?: string;
          default_template_id?: string;
          description?: string;
          id?: string;
          is_default?: boolean;
          logo_url?: string | null;
          paid_product_id?: string | null;
          postal_address?: string;
          published_at?: string | null;
          reply_to_email?: string | null;
          sender_name?: string;
          slug?: string;
          status?: string;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "newsletter_publications_paid_product_id_fkey";
            columns: ["paid_product_id"];
            isOneToOne: false;
            referencedRelation: "commerce_products";
            referencedColumns: ["id"];
          },
        ];
      };
      newsletter_subscriptions: {
        Row: {
          consent_proof: Json;
          contact_id: string;
          created_at: string;
          email_enabled: boolean;
          id: string;
          publication_id: string;
          source: string;
          status: string;
          subscribed_at: string | null;
          unsubscribed_at: string | null;
          updated_at: string;
        };
        Insert: {
          consent_proof?: Json;
          contact_id: string;
          created_at?: string;
          email_enabled?: boolean;
          id?: string;
          publication_id: string;
          source: string;
          status?: string;
          subscribed_at?: string | null;
          unsubscribed_at?: string | null;
          updated_at?: string;
        };
        Update: {
          consent_proof?: Json;
          contact_id?: string;
          created_at?: string;
          email_enabled?: boolean;
          id?: string;
          publication_id?: string;
          source?: string;
          status?: string;
          subscribed_at?: string | null;
          unsubscribed_at?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "newsletter_subscriptions_contact_id_fkey";
            columns: ["contact_id"];
            isOneToOne: false;
            referencedRelation: "audience_contacts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "newsletter_subscriptions_publication_id_fkey";
            columns: ["publication_id"];
            isOneToOne: false;
            referencedRelation: "newsletter_publications";
            referencedColumns: ["id"];
          },
        ];
      };
      commerce_webhook_events: {
        Row: {
          attempts: number;
          created_at: string;
          error_message: string | null;
          event_type: string;
          id: string;
          payload: Json;
          processed_at: string | null;
          provider: string;
          provider_event_id: string;
          status: string;
          updated_at: string;
        };
        Insert: {
          attempts?: number;
          created_at?: string;
          error_message?: string | null;
          event_type: string;
          id?: string;
          payload: Json;
          processed_at?: string | null;
          provider: string;
          provider_event_id: string;
          status?: string;
          updated_at?: string;
        };
        Update: {
          attempts?: number;
          created_at?: string;
          error_message?: string | null;
          event_type?: string;
          id?: string;
          payload?: Json;
          processed_at?: string | null;
          provider?: string;
          provider_event_id?: string;
          status?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      creator_payment_accounts: {
        Row: {
          access_token_ciphertext: string | null;
          charges_enabled: boolean;
          country: string | null;
          created_at: string;
          credential_fingerprint: string | null;
          credential_mode: string;
          creator_id: string;
          default_currency: string | null;
          details_submitted: boolean;
          id: string;
          onboarding_status: string;
          payouts_enabled: boolean;
          provider: string;
          provider_account_id: string | null;
          provider_metadata: Json;
          refresh_token_ciphertext: string | null;
          requirements: Json;
          scopes: string[];
          token_expires_at: string | null;
          updated_at: string;
          webhook_endpoint_id: string | null;
          webhook_secret_ciphertext: string | null;
        };
        Insert: {
          access_token_ciphertext?: string | null;
          charges_enabled?: boolean;
          country?: string | null;
          created_at?: string;
          credential_fingerprint?: string | null;
          credential_mode?: string;
          creator_id: string;
          default_currency?: string | null;
          details_submitted?: boolean;
          id?: string;
          onboarding_status?: string;
          payouts_enabled?: boolean;
          provider: string;
          provider_account_id?: string | null;
          provider_metadata?: Json;
          refresh_token_ciphertext?: string | null;
          requirements?: Json;
          scopes?: string[];
          token_expires_at?: string | null;
          updated_at?: string;
          webhook_endpoint_id?: string | null;
          webhook_secret_ciphertext?: string | null;
        };
        Update: {
          access_token_ciphertext?: string | null;
          charges_enabled?: boolean;
          country?: string | null;
          created_at?: string;
          credential_fingerprint?: string | null;
          credential_mode?: string;
          creator_id?: string;
          default_currency?: string | null;
          details_submitted?: boolean;
          id?: string;
          onboarding_status?: string;
          payouts_enabled?: boolean;
          provider?: string;
          provider_account_id?: string | null;
          provider_metadata?: Json;
          refresh_token_ciphertext?: string | null;
          requirements?: Json;
          scopes?: string[];
          token_expires_at?: string | null;
          updated_at?: string;
          webhook_endpoint_id?: string | null;
          webhook_secret_ciphertext?: string | null;
        };
        Relationships: [];
      };
      custom_domains: {
        Row: {
          cloudflare_hostname_id: string | null;
          created_at: string;
          hostname: string;
          id: string;
          last_checked_at: string | null;
          last_error: string | null;
          ssl_status: string;
          status: string;
          updated_at: string;
          user_id: string;
          verification_records: Json;
        };
        Insert: {
          cloudflare_hostname_id?: string | null;
          created_at?: string;
          hostname: string;
          id?: string;
          last_checked_at?: string | null;
          last_error?: string | null;
          ssl_status?: string;
          status?: string;
          updated_at?: string;
          user_id: string;
          verification_records?: Json;
        };
        Update: {
          cloudflare_hostname_id?: string | null;
          created_at?: string;
          hostname?: string;
          id?: string;
          last_checked_at?: string | null;
          last_error?: string | null;
          ssl_status?: string;
          status?: string;
          updated_at?: string;
          user_id?: string;
          verification_records?: Json;
        };
        Relationships: [];
      };
      page_system_item_layouts: {
        Row: {
          created_at: string;
          h: number;
          item_key: string;
          page_id: string;
          position: number;
          updated_at: string;
          w: number;
          x: number;
          y: number;
        };
        Insert: {
          created_at?: string;
          h: number;
          item_key: string;
          page_id: string;
          position: number;
          updated_at?: string;
          w: number;
          x: number;
          y: number;
        };
        Update: {
          created_at?: string;
          h?: number;
          item_key?: string;
          page_id?: string;
          position?: number;
          updated_at?: string;
          w?: number;
          x?: number;
          y?: number;
        };
        Relationships: [
          {
            foreignKeyName: "page_system_item_layouts_page_id_fkey";
            columns: ["page_id"];
            isOneToOne: false;
            referencedRelation: "pages";
            referencedColumns: ["id"];
          },
        ];
      };
      pages: {
        Row: {
          created_at: string;
          id: string;
          is_visible: boolean;
          visibility_source: string;
          name: string;
          position: number;
          slug: string;
          system: string | null;
          updated_at: string;
          url: string | null;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          is_visible?: boolean;
          visibility_source?: string;
          name: string;
          position?: number;
          slug: string;
          system?: string | null;
          updated_at?: string;
          url?: string | null;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          is_visible?: boolean;
          visibility_source?: string;
          name?: string;
          position?: number;
          slug?: string;
          system?: string | null;
          updated_at?: string;
          url?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      payments: {
        Row: {
          settlement_tax: number | null;
          dodo_charge_type: string | null;
          billing_contract_catalog: string | null;
          checkout_session_id: string | null;
          created_at: string;
          currency: string;
          id: string;
          occurred_at: string | null;
          payment_id: string;
          payment_method: string | null;
          product_id: string | null;
          refund_status: string | null;
          settlement_amount: number | null;
          settlement_currency: string | null;
          status: string;
          subscription_id: string | null;
          tax: number | null;
          total_amount: number;
          updated_at: string;
          user_id: string | null;
        };
        Insert: {
          settlement_tax?: number | null;
          dodo_charge_type?: string | null;
          billing_contract_catalog?: string | null;
          checkout_session_id?: string | null;
          created_at?: string;
          currency: string;
          id?: string;
          occurred_at?: string | null;
          payment_id: string;
          payment_method?: string | null;
          product_id?: string | null;
          refund_status?: string | null;
          settlement_amount?: number | null;
          settlement_currency?: string | null;
          status: string;
          subscription_id?: string | null;
          tax?: number | null;
          total_amount?: number;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          settlement_tax?: number | null;
          dodo_charge_type?: string | null;
          billing_contract_catalog?: string | null;
          checkout_session_id?: string | null;
          created_at?: string;
          currency?: string;
          id?: string;
          occurred_at?: string | null;
          payment_id?: string;
          payment_method?: string | null;
          product_id?: string | null;
          refund_status?: string | null;
          settlement_amount?: number | null;
          settlement_currency?: string | null;
          status?: string;
          subscription_id?: string | null;
          tax?: number | null;
          total_amount?: number;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [];
      };
      profile_views: {
        Row: {
          browser: string | null;
          city: string | null;
          country: string | null;
          created_at: string;
          device: string | null;
          event_id: string | null;
          id: string;
          referrer: string | null;
          source: string | null;
          user_agent: string | null;
          user_id: string;
          visitor_hash: string | null;
        };
        Insert: {
          browser?: string | null;
          city?: string | null;
          country?: string | null;
          created_at?: string;
          device?: string | null;
          event_id?: string | null;
          id?: string;
          referrer?: string | null;
          source?: string | null;
          user_agent?: string | null;
          user_id: string;
          visitor_hash?: string | null;
        };
        Update: {
          browser?: string | null;
          city?: string | null;
          country?: string | null;
          created_at?: string;
          device?: string | null;
          event_id?: string | null;
          id?: string;
          referrer?: string | null;
          source?: string | null;
          user_agent?: string | null;
          user_id?: string;
          visitor_hash?: string | null;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          accent_color: string;
          account_timezone: string | null;
          analytics_timezone: string | null;
          avatar_url: string | null;
          badge_hidden: boolean;
          bio: string;
          booking_onboarded_at: string | null;
          calendar_page_enabled: boolean;
          calendar_page_name: string;
          social_insights_enabled: boolean;
          social_insights_period_days: number;
          store_page_enabled: boolean;
          commerce_default_currency: string;
          cover_url: string | null;
          created_at: string;
          display_name: string;
          explore_category: string;
          explore_opted_in_at: string | null;
          explore_review_status: string;
          explore_reviewed_at: string | null;
          explore_reviewed_by: string | null;
          font: string;
          header_mode: string;
          id: string;
          is_pro: boolean;
          meta_description: string | null;
          meta_title: string | null;
          noindex: boolean;
          onboarded: boolean;
          plan_id: string;
          billing_catalog: string;
          billing_lifecycle: Json | null;
          trial_ends_at: string | null;
          page_published: boolean;
          pattern: string;
          pattern_settings: Json;
          primary_font: string | null;
          secondary_font: string | null;
          show_in_explore: boolean;
          theme: Database["public"]["Enums"]["theme_mode"];
          updated_at: string;
          username: string;
          username_changed_at: string | null;
        };
        Insert: {
          accent_color?: string;
          account_timezone?: string | null;
          analytics_timezone?: string | null;
          avatar_url?: string | null;
          badge_hidden?: boolean;
          bio?: string;
          booking_onboarded_at?: string | null;
          calendar_page_enabled?: boolean;
          calendar_page_name?: string;
          social_insights_enabled?: boolean;
          social_insights_period_days?: number;
          store_page_enabled?: boolean;
          commerce_default_currency?: string;
          cover_url?: string | null;
          created_at?: string;
          display_name?: string;
          explore_category?: string;
          explore_opted_in_at?: string | null;
          explore_review_status?: string;
          explore_reviewed_at?: string | null;
          explore_reviewed_by?: string | null;
          font?: string;
          header_mode?: string;
          id: string;
          is_pro?: boolean;
          meta_description?: string | null;
          meta_title?: string | null;
          noindex?: boolean;
          onboarded?: boolean;
          plan_id?: string;
          billing_catalog?: string;
          billing_lifecycle?: Json | null;
          trial_ends_at?: string | null;
          page_published?: boolean;
          pattern?: string;
          pattern_settings?: Json;
          primary_font?: string | null;
          secondary_font?: string | null;
          show_in_explore?: boolean;
          theme?: Database["public"]["Enums"]["theme_mode"];
          updated_at?: string;
          username: string;
          username_changed_at?: string | null;
        };
        Update: {
          accent_color?: string;
          account_timezone?: string | null;
          analytics_timezone?: string | null;
          avatar_url?: string | null;
          badge_hidden?: boolean;
          bio?: string;
          booking_onboarded_at?: string | null;
          calendar_page_enabled?: boolean;
          calendar_page_name?: string;
          social_insights_enabled?: boolean;
          social_insights_period_days?: number;
          store_page_enabled?: boolean;
          commerce_default_currency?: string;
          cover_url?: string | null;
          created_at?: string;
          display_name?: string;
          explore_category?: string;
          explore_opted_in_at?: string | null;
          explore_review_status?: string;
          explore_reviewed_at?: string | null;
          explore_reviewed_by?: string | null;
          font?: string;
          header_mode?: string;
          id?: string;
          is_pro?: boolean;
          meta_description?: string | null;
          meta_title?: string | null;
          noindex?: boolean;
          onboarded?: boolean;
          plan_id?: string;
          billing_catalog?: string;
          billing_lifecycle?: Json | null;
          trial_ends_at?: string | null;
          page_published?: boolean;
          pattern?: string;
          pattern_settings?: Json;
          primary_font?: string | null;
          secondary_font?: string | null;
          show_in_explore?: boolean;
          theme?: Database["public"]["Enums"]["theme_mode"];
          updated_at?: string;
          username?: string;
          username_changed_at?: string | null;
        };
        Relationships: [];
      };
      refunds: {
        Row: {
          amount: number;
          created_at: string;
          currency: string;
          id: string;
          occurred_at: string | null;
          payment_id: string;
          reason: string | null;
          refund_id: string;
          status: string;
          updated_at: string;
          user_id: string | null;
        };
        Insert: {
          amount?: number;
          created_at?: string;
          currency: string;
          id?: string;
          occurred_at?: string | null;
          payment_id: string;
          reason?: string | null;
          refund_id: string;
          status: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          amount?: number;
          created_at?: string;
          currency?: string;
          id?: string;
          occurred_at?: string | null;
          payment_id?: string;
          reason?: string | null;
          refund_id?: string;
          status?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [];
      };
      seo_articles: {
        Row: {
          body: Json;
          citations: Json;
          created_at: string;
          description: string;
          excerpt: string;
          faqs: Json;
          id: string;
          image_alt: string | null;
          image_key: string | null;
          internal_links: Json;
          performance: Json;
          published_at: string | null;
          redirect_to: string | null;
          slug: string;
          status: string;
          title: string;
          tldr: Json;
          topic_id: string;
          updated_at: string;
          validation_report: Json;
        };
        Insert: {
          body: Json;
          citations: Json;
          created_at?: string;
          description: string;
          excerpt: string;
          faqs?: Json;
          id?: string;
          image_alt?: string | null;
          image_key?: string | null;
          internal_links?: Json;
          performance?: Json;
          published_at?: string | null;
          redirect_to?: string | null;
          slug: string;
          status?: string;
          title: string;
          tldr: Json;
          topic_id: string;
          updated_at?: string;
          validation_report?: Json;
        };
        Update: {
          body?: Json;
          citations?: Json;
          created_at?: string;
          description?: string;
          excerpt?: string;
          faqs?: Json;
          id?: string;
          image_alt?: string | null;
          image_key?: string | null;
          internal_links?: Json;
          performance?: Json;
          published_at?: string | null;
          redirect_to?: string | null;
          slug?: string;
          status?: string;
          title?: string;
          tldr?: Json;
          topic_id?: string;
          updated_at?: string;
          validation_report?: Json;
        };
        Relationships: [
          {
            foreignKeyName: "seo_articles_topic_id_fkey";
            columns: ["topic_id"];
            isOneToOne: true;
            referencedRelation: "seo_topics";
            referencedColumns: ["id"];
          },
        ];
      };
      seo_runs: {
        Row: {
          actor_user_id: string | null;
          article_id: string | null;
          checkpoints: Json;
          created_at: string;
          environment: string;
          error_summary: string | null;
          id: string;
          idempotency_key: string;
          kind: string;
          lease_expires_at: string | null;
          next_retry_at: string | null;
          notification_sent_at: string | null;
          provider_usage: Json;
          publication_date: string | null;
          publication_slot: string;
          stage: string;
          stage_attempts: Json;
          status: string;
          topic_id: string | null;
          updated_at: string;
        };
        Insert: {
          actor_user_id?: string | null;
          article_id?: string | null;
          checkpoints?: Json;
          created_at?: string;
          environment: string;
          error_summary?: string | null;
          id?: string;
          idempotency_key: string;
          kind: string;
          lease_expires_at?: string | null;
          next_retry_at?: string | null;
          notification_sent_at?: string | null;
          provider_usage?: Json;
          publication_date?: string | null;
          publication_slot?: string;
          stage: string;
          stage_attempts?: Json;
          status: string;
          topic_id?: string | null;
          updated_at?: string;
        };
        Update: {
          actor_user_id?: string | null;
          article_id?: string | null;
          checkpoints?: Json;
          created_at?: string;
          environment?: string;
          error_summary?: string | null;
          id?: string;
          idempotency_key?: string;
          kind?: string;
          lease_expires_at?: string | null;
          next_retry_at?: string | null;
          notification_sent_at?: string | null;
          provider_usage?: Json;
          publication_date?: string | null;
          publication_slot?: string;
          stage?: string;
          stage_attempts?: Json;
          status?: string;
          topic_id?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "seo_runs_actor_user_id_fkey";
            columns: ["actor_user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "seo_runs_article_id_fkey";
            columns: ["article_id"];
            isOneToOne: false;
            referencedRelation: "seo_articles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "seo_runs_topic_id_fkey";
            columns: ["topic_id"];
            isOneToOne: false;
            referencedRelation: "seo_topics";
            referencedColumns: ["id"];
          },
        ];
      };
      seo_topics: {
        Row: {
          angle: string;
          cluster_key: string;
          created_at: string;
          evidence: Json;
          id: string;
          intent: string;
          normalized_keyword: string;
          primary_keyword: string;
          rejection_reason: string | null;
          score: Json;
          status: string;
          target_url: string | null;
          updated_at: string;
        };
        Insert: {
          angle: string;
          cluster_key: string;
          created_at?: string;
          evidence: Json;
          id?: string;
          intent: string;
          normalized_keyword: string;
          primary_keyword: string;
          rejection_reason?: string | null;
          score: Json;
          status?: string;
          target_url?: string | null;
          updated_at?: string;
        };
        Update: {
          angle?: string;
          cluster_key?: string;
          created_at?: string;
          evidence?: Json;
          id?: string;
          intent?: string;
          normalized_keyword?: string;
          primary_keyword?: string;
          rejection_reason?: string | null;
          score?: Json;
          status?: string;
          target_url?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      social_connections: {
        Row: {
          access_token: string;
          facebook_user_access_token: string | null;
          connection_health: string;
          created_at: string;
          id: string;
          last_error: string | null;
          last_health_check_at: string | null;
          last_refreshed_at: string | null;
          last_verified_at: string | null;
          last_webhook_at: string | null;
          metadata: Json;
          provider: string;
          provider_avatar_url: string | null;
          provider_display_name: string | null;
          provider_error_code: string | null;
          provider_handle: string;
          provider_user_id: string;
          reauth_required: boolean;
          refresh_token: string | null;
          scopes: string[];
          status: string;
          token_expires_at: string | null;
          updated_at: string;
          user_id: string;
          webhook_fields: string[];
        };
        Insert: {
          facebook_user_access_token?: string | null;
          access_token: string;
          connection_health?: string;
          created_at?: string;
          id?: string;
          last_error?: string | null;
          last_health_check_at?: string | null;
          last_refreshed_at?: string | null;
          last_verified_at?: string | null;
          last_webhook_at?: string | null;
          metadata?: Json;
          provider: string;
          provider_avatar_url?: string | null;
          provider_display_name?: string | null;
          provider_error_code?: string | null;
          provider_handle: string;
          provider_user_id: string;
          reauth_required?: boolean;
          refresh_token?: string | null;
          scopes?: string[];
          status?: string;
          token_expires_at?: string | null;
          updated_at?: string;
          user_id: string;
          webhook_fields?: string[];
        };
        Update: {
          facebook_user_access_token?: string | null;
          access_token?: string;
          connection_health?: string;
          created_at?: string;
          id?: string;
          last_error?: string | null;
          last_health_check_at?: string | null;
          last_refreshed_at?: string | null;
          last_verified_at?: string | null;
          last_webhook_at?: string | null;
          metadata?: Json;
          provider?: string;
          provider_avatar_url?: string | null;
          provider_display_name?: string | null;
          provider_error_code?: string | null;
          provider_handle?: string;
          provider_user_id?: string;
          reauth_required?: boolean;
          refresh_token?: string | null;
          scopes?: string[];
          status?: string;
          token_expires_at?: string | null;
          updated_at?: string;
          user_id?: string;
          webhook_fields?: string[];
        };
        Relationships: [];
      };
      social_oauth_states: {
        Row: {
          code_verifier: string | null;
          created_at: string;
          expires_at: string;
          id: string;
          metadata: Json;
          provider: string;
          redirect_uri: string | null;
          user_id: string;
        };
        Insert: {
          code_verifier?: string | null;
          created_at?: string;
          expires_at?: string;
          id?: string;
          metadata?: Json;
          provider: string;
          redirect_uri?: string | null;
          user_id: string;
        };
        Update: {
          code_verifier?: string | null;
          created_at?: string;
          expires_at?: string;
          id?: string;
          metadata?: Json;
          provider?: string;
          redirect_uri?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      social_preview_attempts: {
        Row: {
          attempt_number: number;
          browser_ms: number | null;
          created_at: string;
          duration_ms: number;
          id: number;
          outcome: string;
          platform: string;
          source: string;
          used_bright: boolean;
        };
        Insert: {
          attempt_number: number;
          browser_ms?: number | null;
          created_at?: string;
          duration_ms: number;
          id?: number;
          outcome: string;
          platform: string;
          source: string;
          used_bright?: boolean;
        };
        Update: {
          attempt_number?: number;
          browser_ms?: number | null;
          created_at?: string;
          duration_ms?: number;
          id?: number;
          outcome?: string;
          platform?: string;
          source?: string;
          used_bright?: boolean;
        };
        Relationships: [];
      };
      social_preview_budgets: {
        Row: {
          period_start: string;
          provider: string;
          updated_at: string;
          used: number;
        };
        Insert: {
          period_start: string;
          provider: string;
          updated_at?: string;
          used?: number;
        };
        Update: {
          period_start?: string;
          provider?: string;
          updated_at?: string;
          used?: number;
        };
        Relationships: [];
      };
      social_preview_cache: {
        Row: {
          cache_key: string;
          expires_at: string;
          fetched_at: string;
          handle: string;
          platform: string;
          preview: Json;
          stale_until: string;
        };
        Insert: {
          cache_key: string;
          expires_at: string;
          fetched_at?: string;
          handle: string;
          platform: string;
          preview: Json;
          stale_until: string;
        };
        Update: {
          cache_key?: string;
          expires_at?: string;
          fetched_at?: string;
          handle?: string;
          platform?: string;
          preview?: Json;
          stale_until?: string;
        };
        Relationships: [];
      };
      subscriptions: {
        Row: {
          amount: number | null;
          billing_interval: string | null;
          cancel_at_period_end: boolean;
          canceled_at: string | null;
          contact_tier_contacts: number;
          created_at: string;
          currency: string | null;
          current_period_end: string | null;
          customer_id: string | null;
          dodo_subscription_id: string | null;
          id: string;
          plan_id: string;
          billing_catalog: string;
          trial_ends_at: string | null;
          pending_plan_effective_at: string | null;
          pending_plan_id: string | null;
          retention_offer_expires_at: string | null;
          retention_offer_reason: string | null;
          retention_offer_redeemed_at: string | null;
          price_id: string | null;
          product_id: string | null;
          status: Database["public"]["Enums"]["subscription_status"];
          storage_addon_units: number;
          stripe_subscription_id: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          amount?: number | null;
          billing_interval?: string | null;
          cancel_at_period_end?: boolean;
          canceled_at?: string | null;
          contact_tier_contacts?: number;
          created_at?: string;
          currency?: string | null;
          current_period_end?: string | null;
          customer_id?: string | null;
          dodo_subscription_id?: string | null;
          id?: string;
          plan_id?: string;
          billing_catalog?: string;
          trial_ends_at?: string | null;
          pending_plan_effective_at?: string | null;
          pending_plan_id?: string | null;
          retention_offer_expires_at?: string | null;
          retention_offer_reason?: string | null;
          retention_offer_redeemed_at?: string | null;
          price_id?: string | null;
          product_id?: string | null;
          status: Database["public"]["Enums"]["subscription_status"];
          storage_addon_units?: number;
          stripe_subscription_id?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          amount?: number | null;
          billing_interval?: string | null;
          cancel_at_period_end?: boolean;
          canceled_at?: string | null;
          contact_tier_contacts?: number;
          created_at?: string;
          currency?: string | null;
          current_period_end?: string | null;
          customer_id?: string | null;
          dodo_subscription_id?: string | null;
          id?: string;
          plan_id?: string;
          billing_catalog?: string;
          trial_ends_at?: string | null;
          pending_plan_effective_at?: string | null;
          pending_plan_id?: string | null;
          retention_offer_expires_at?: string | null;
          retention_offer_reason?: string | null;
          retention_offer_redeemed_at?: string | null;
          price_id?: string | null;
          product_id?: string | null;
          status?: Database["public"]["Enums"]["subscription_status"];
          storage_addon_units?: number;
          stripe_subscription_id?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      user_roles: {
        Row: {
          id: string;
          role: Database["public"]["Enums"]["app_role"];
          user_id: string;
        };
        Insert: {
          id?: string;
          role: Database["public"]["Enums"]["app_role"];
          user_id: string;
        };
        Update: {
          id?: string;
          role?: Database["public"]["Enums"]["app_role"];
          user_id?: string;
        };
        Relationships: [];
      };
      workspace_recovery_checkouts: {
        Row: {
          billing_product_id: string | null;
          checkout_url: string | null;
          created_at: string;
          id: string;
          session_id: string | null;
          workspace_id: string;
        };
        Insert: {
          billing_product_id?: string | null;
          checkout_url?: string | null;
          created_at?: string;
          id?: string;
          session_id?: string | null;
          workspace_id: string;
        };
        Update: {
          billing_product_id?: string | null;
          checkout_url?: string | null;
          created_at?: string;
          id?: string;
          session_id?: string | null;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "workspace_recovery_checkouts_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      commerce_community_auth_limits: {
        Row: {
          avatar_day: string;
          avatar_upload_count: number;
          day: string;
          failed_attempts: number;
          grant_id: string;
          issued_count: number;
          last_issued_at: string | null;
          updated_at: string;
        };
        Insert: {
          avatar_day?: string;
          avatar_upload_count?: number;
          day?: string;
          failed_attempts?: number;
          grant_id: string;
          issued_count?: number;
          last_issued_at?: string | null;
          updated_at?: string;
        };
        Update: {
          avatar_day?: string;
          avatar_upload_count?: number;
          day?: string;
          failed_attempts?: number;
          grant_id?: string;
          issued_count?: number;
          last_issued_at?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "commerce_community_auth_limits_grant_id_fkey";
            columns: ["grant_id"];
            isOneToOne: true;
            referencedRelation: "commerce_access_grants";
            referencedColumns: ["id"];
          },
        ];
      };
      commerce_community_channels: {
        Row: {
          archived_at: string | null;
          created_at: string;
          creator_id: string;
          description: string;
          id: string;
          name: string;
          position: number;
          posting_mode: string;
          product_id: string;
          updated_at: string;
        };
        Insert: {
          archived_at?: string | null;
          created_at?: string;
          creator_id: string;
          description?: string;
          id?: string;
          name: string;
          position?: number;
          posting_mode?: string;
          product_id: string;
          updated_at?: string;
        };
        Update: {
          archived_at?: string | null;
          created_at?: string;
          creator_id?: string;
          description?: string;
          id?: string;
          name?: string;
          position?: number;
          posting_mode?: string;
          product_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "commerce_community_channels_creator_id_fkey";
            columns: ["creator_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "commerce_community_channels_creator_id_fkey";
            columns: ["creator_id"];
            isOneToOne: false;
            referencedRelation: "sitemap_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "commerce_community_channels_product_id_creator_id_fkey";
            columns: ["product_id", "creator_id"];
            isOneToOne: false;
            referencedRelation: "commerce_products";
            referencedColumns: ["id", "creator_id"];
          },
          {
            foreignKeyName: "commerce_community_channels_product_id_creator_id_fkey";
            columns: ["product_id", "creator_id"];
            isOneToOne: false;
            referencedRelation: "sitemap_products";
            referencedColumns: ["id", "creator_id"];
          },
        ];
      };
      commerce_community_email_challenges: {
        Row: {
          code_hash: string;
          consumed_at: string | null;
          created_at: string;
          email_normalized: string;
          expires_at: string;
          failed_attempts: number;
          grant_id: string;
          id: string;
          superseded_at: string | null;
        };
        Insert: {
          code_hash: string;
          consumed_at?: string | null;
          created_at?: string;
          email_normalized: string;
          expires_at?: string;
          failed_attempts?: number;
          grant_id: string;
          id: string;
          superseded_at?: string | null;
        };
        Update: {
          code_hash?: string;
          consumed_at?: string | null;
          created_at?: string;
          email_normalized?: string;
          expires_at?: string;
          failed_attempts?: number;
          grant_id?: string;
          id?: string;
          superseded_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "commerce_community_email_challenges_grant_id_fkey";
            columns: ["grant_id"];
            isOneToOne: false;
            referencedRelation: "commerce_access_grants";
            referencedColumns: ["id"];
          },
        ];
      };
      commerce_community_member_sessions: {
        Row: {
          created_at: string;
          email_normalized: string;
          expires_at: string;
          grant_id: string;
          id: string;
          revoked_at: string | null;
          token_hash: string;
        };
        Insert: {
          created_at?: string;
          email_normalized: string;
          expires_at: string;
          grant_id: string;
          id?: string;
          revoked_at?: string | null;
          token_hash: string;
        };
        Update: {
          created_at?: string;
          email_normalized?: string;
          expires_at?: string;
          grant_id?: string;
          id?: string;
          revoked_at?: string | null;
          token_hash?: string;
        };
        Relationships: [
          {
            foreignKeyName: "commerce_community_member_sessions_grant_id_fkey";
            columns: ["grant_id"];
            isOneToOne: false;
            referencedRelation: "commerce_access_grants";
            referencedColumns: ["id"];
          },
        ];
      };
      commerce_community_post_likes: {
        Row: {
          access_grant_id: string;
          created_at: string;
          creator_id: string;
          post_id: string;
          product_id: string;
        };
        Insert: {
          access_grant_id: string;
          created_at?: string;
          creator_id: string;
          post_id: string;
          product_id: string;
        };
        Update: {
          access_grant_id?: string;
          created_at?: string;
          creator_id?: string;
          post_id?: string;
          product_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "commerce_community_post_likes_access_grant_id_product_id_c_fkey";
            columns: ["access_grant_id", "product_id", "creator_id"];
            isOneToOne: false;
            referencedRelation: "commerce_access_grants";
            referencedColumns: ["id", "product_id", "creator_id"];
          },
          {
            foreignKeyName: "commerce_community_post_likes_post_id_product_id_creator_i_fkey";
            columns: ["post_id", "product_id", "creator_id"];
            isOneToOne: false;
            referencedRelation: "commerce_community_posts";
            referencedColumns: ["id", "product_id", "creator_id"];
          },
        ];
      };
    };
    Views: {
      sitemap_products: {
        Row: {
          creator_id: string;
          creator_is_pro: boolean;
          creator_noindex: boolean;
          creator_onboarded: boolean;
          creator_plan_id: string;
          creator_username: string;
          description: string;
          id: string;
          kind: Database["public"]["Enums"]["commerce_product_kind"];
          noindex: boolean;
          public_slug: string;
          status: Database["public"]["Enums"]["commerce_product_status"];
          title: string;
          updated_at: string;
        };
        Relationships: [];
      };
      sitemap_profiles: {
        Row: {
          avatar_url: string | null;
          bio: string | null;
          display_name: string;
          has_public_content: boolean;
          id: string;
          is_pro: boolean;
          meta_description: string | null;
          noindex: boolean;
          onboarded: boolean;
          plan_id: string;
          updated_at: string;
          username: string;
        };
        Relationships: [];
      };
    };
    Functions: {
      reserve_workspace_checkout_for_product: {
        Args: { p_workspace_id: string; p_product_id: string };
        Returns: Json;
      };
      claim_telegram_action: {
        Args: { p_action_id: string; p_chat_id: string; p_now?: string };
        Returns: Database["public"]["Tables"]["telegram_actions"]["Row"][];
      };
      claim_telegram_update: {
        Args: { p_now?: string; p_update_id: number };
        Returns: Database["public"]["Tables"]["telegram_update_receipts"]["Row"][];
      };
      finish_telegram_update: {
        Args: {
          p_error_message?: string | null;
          p_now?: string;
          p_status: string;
          p_update_id: number;
        };
        Returns: boolean;
      };
      append_seo_control_event: {
        Args: {
          p_action: string;
          p_actor_user_id?: string | null;
          p_environment: string;
        };
        Returns: string;
      };
      claim_due_seo_runs: {
        Args: {
          p_environment: string;
          p_limit?: number;
          p_now?: string;
        };
        Returns: Database["public"]["Tables"]["seo_runs"]["Row"][];
      };
      claim_seo_publication_run: {
        Args: {
          p_environment: string;
          p_now?: string;
          p_publication_date: string;
        };
        Returns: Database["public"]["Tables"]["seo_runs"]["Row"][];
      };
      publish_seo_article: {
        Args: {
          p_article_id: string;
          p_published_at?: string;
          p_run_id: string;
        };
        Returns: boolean;
      };
      reserve_seo_bright_data_request: {
        Args: { p_environment: string; p_limit: number; p_month: string };
        Returns: boolean;
      };
      reopen_seo_cloud_run: {
        Args: {
          p_article_id?: string | null;
          p_checkpoints: Json;
          p_environment: string;
          p_idempotency_key: string;
          p_next_retry_at: string;
          p_now?: string;
          p_publication_date: string;
          p_publication_slot: string;
          p_source_run_id: string;
          p_topic_id: string;
        };
        Returns: Database["public"]["Tables"]["seo_runs"]["Row"];
      };
      claim_due_content_routines: {
        Args: { p_limit?: number; p_now?: string };
        Returns: Database["public"]["Tables"]["content_routine_runs"]["Row"][];
      };
      finish_content_routine_run: {
        Args: {
          p_error_message?: string | null;
          p_next_run_at?: string | null;
          p_result_count?: number;
          p_run_id: string;
          p_status: string;
        };
        Returns: boolean;
      };
      archive_newsletter_publication: {
        Args: {
          p_confirmation: string;
          p_creator_id: string;
          p_publication_id: string;
        };
        Returns: Database["public"]["Tables"]["newsletter_publications"]["Row"];
      };
      adjust_social_preview_budget: {
        Args: {
          p_delta: number;
          p_period_start: string;
          p_provider: string;
        };
        Returns: undefined;
      };
      claim_social_preview_budget: {
        Args: {
          p_limit: number;
          p_period_start: string;
          p_provider: string;
          p_units: number;
        };
        Returns: boolean;
      };
      reorder_creator_pages: {
        Args: {
          page_ids: string[];
        };
        Returns: undefined;
      };
      replace_page_system_item_layout: {
        Args: {
          layout_items: Json;
          target_page_id: string;
        };
        Returns: undefined;
      };
      set_default_newsletter_publication: {
        Args: { p_creator_id: string; p_publication_id: string };
        Returns: Database["public"]["Tables"]["newsletter_publications"]["Row"];
      };
      set_creator_account_timezone: {
        Args: {
          p_detected_timezone: string;
          p_manual_timezone: string | null;
        };
        Returns: string;
      };
      get_explore_profiles: {
        Args: {
          p_category?: string | null;
          p_limit?: number;
          p_offset?: number;
          p_query?: string;
        };
        Returns: {
          avatar_url: string | null;
          bio: string;
          display_name: string;
          explore_category: string;
          total_count: number;
          updated_at: string;
          username: string;
          visit_count: number;
        }[];
      };
      get_founder_explore_reviews: {
        Args: {
          p_limit?: number;
          p_offset?: number;
          p_queue: string;
        };
        Returns: {
          avatar_url: string | null;
          bio: string;
          display_name: string;
          email: string;
          explore_category: string;
          explore_opted_in_at: string | null;
          explore_review_status: string;
          explore_reviewed_at: string | null;
          updated_at: string | null;
          card_count: number;
          noindex: boolean;
          onboarded: boolean;
          pending_count: number;
          show_in_explore: boolean;
          total_count: number;
          user_id: string;
          username: string;
        }[];
      };
      get_founder_complimentary_plan_grants: {
        Args: Record<PropertyKey, never>;
        Returns: {
          display_name: string;
          email: string;
          expires_at: string;
          granted_at: string;
          granted_by_email: string;
          id: string;
          last_sign_in_at: string;
          plan_id: string;
          revoked_at: string;
          status: string;
          user_created_at: string;
          user_id: string;
          username: string;
        }[];
      };
      grant_complimentary_plan: {
        Args: {
          p_duration_days?: number;
          p_email: string;
          p_granted_by: string;
          p_plan_id: string;
          p_workspace_id?: string;
        };
        Returns: undefined;
      };
      get_founder_complimentary_workspaces: {
        Args: { p_email: string };
        Returns: {
          workspace_id: string;
          username: string | null;
          display_name: string;
          workspace_status: string;
          plan_id: string;
          complimentary_plan_id: string | null;
          complimentary_expires_at: string | null;
        }[];
      };
      expire_complimentary_plan_grant: {
        Args: { p_grant_id: string };
        Returns: undefined;
      };
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"];
          _user_id: string;
        };
        Returns: boolean;
      };
      track_event: {
        Args: {
          _block_id?: string;
          _kind: string;
          _referrer?: string;
          _user_id: string;
          _visitor_hash?: string;
        };
        Returns: undefined;
      };
      revoke_complimentary_plan: {
        Args: { p_grant_id: string };
        Returns: undefined;
      };
      issue_commerce_community_email_code: {
        Args: {
          p_challenge_id: string;
          p_code_hash: string;
          p_email: string;
          p_email_payload: Json;
          p_grant_id: string;
        };
        Returns: Json;
      };
      consume_commerce_community_email_code: {
        Args: {
          p_challenge_id: string;
          p_code_hash: string;
          p_email: string;
          p_grant_id: string;
          p_session_expires_at: string;
          p_session_token_hash: string;
        };
        Returns: Json;
      };
      begin_commerce_community_avatar_upload: {
        Args: {
          p_email: string;
          p_grant_id: string;
          p_session_token_hash: string;
        };
        Returns: Json;
      };
      register_commerce_community_avatar: {
        Args: {
          p_email: string;
          p_grant_id: string;
          p_key: string;
          p_session_token_hash: string;
          p_url: string;
        };
        Returns: Json;
      };
      save_commerce_community_preferences: {
        Args: {
          p_avatar_url: string;
          p_display_name: string;
          p_email: string;
          p_grant_id: string;
          p_notifications_enabled: boolean;
          p_session_token_hash: string;
          p_update_avatar?: boolean;
        };
        Returns: Json;
      };
      get_commerce_community_like_summaries: {
        Args: {
          p_creator_id: string;
          p_member_grant_id?: string;
          p_post_ids: string[];
          p_product_id: string;
        };
        Returns: {
          like_count: number;
          liked_by_member: boolean;
          post_id: string;
        }[];
      };
      set_commerce_community_post_like: {
        Args: {
          p_email: string;
          p_grant_id: string;
          p_liked: boolean;
          p_post_id: string;
          p_session_token_hash: string;
        };
        Returns: Json;
      };
    };
    Enums: {
      app_role: "user" | "admin";
      block_type:
        | "social_link"
        | "generic_link"
        | "image"
        | "image_gallery"
        | "video"
        | "spotify"
        | "link_preview"
        | "map"
        | "heading"
        | "note"
        | "quote"
        | "email_capture"
        | "booking"
        | "tip_jar"
        | "contact"
        | "audio"
        | "file_download"
        | "divider"
        | "section_title"
        | "experience"
        | "commerce";
      commerce_access_status: "active" | "revoked" | "expired";
      commerce_order_status:
        "pending" | "paid" | "failed" | "refunded" | "partially_refunded" | "disputed" | "canceled";
      commerce_pricing_type: "free" | "one_time" | "subscription";
      commerce_product_kind:
        | "digital_product"
        | "coaching_call"
        | "course"
        | "webinar"
        | "paid_community"
        | "membership"
        | "custom_product"
        | "priority_dm"
        | "bundle"
        | "lead_form"
        | "bento_affiliate"
        | "newsletter";
      commerce_product_status: "draft" | "published" | "archived";
      subscription_status:
        "active" | "trialing" | "past_due" | "paused" | "canceled" | "incomplete";
      theme_mode: "light" | "dark" | "system";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      app_role: ["user", "admin"],
      block_type: [
        "social_link",
        "generic_link",
        "image",
        "image_gallery",
        "video",
        "spotify",
        "link_preview",
        "map",
        "heading",
        "note",
        "quote",
        "email_capture",
        "booking",
        "tip_jar",
        "contact",
        "audio",
        "file_download",
        "divider",
        "section_title",
        "experience",
        "commerce",
      ],
      commerce_access_status: ["active", "revoked", "expired"],
      commerce_order_status: [
        "pending",
        "paid",
        "failed",
        "refunded",
        "partially_refunded",
        "disputed",
        "canceled",
      ],
      commerce_pricing_type: ["free", "one_time", "subscription"],
      commerce_product_kind: [
        "digital_product",
        "coaching_call",
        "course",
        "webinar",
        "paid_community",
        "membership",
        "custom_product",
        "priority_dm",
        "bundle",
        "lead_form",
        "bento_affiliate",
        "newsletter",
      ],
      commerce_product_status: ["draft", "published", "archived"],
      subscription_status: ["active", "trialing", "past_due", "paused", "canceled", "incomplete"],
      theme_mode: ["light", "dark", "system"],
    },
  },
} as const;
