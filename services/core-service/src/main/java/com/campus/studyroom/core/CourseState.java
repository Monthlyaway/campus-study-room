package com.campus.studyroom.core;

import com.campus.studyroom.api.ApiException;
import jakarta.servlet.http.HttpServletRequest;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class CourseState {
  private final JdbcTemplate sql;
  private final Clock clock;
  private final Events events;
  private final CourseDevices devices;
  private final TaskExecutor tasks;

  public CourseState(JdbcTemplate sql, Clock clock, Events events, CourseDevices devices, TaskExecutor tasks) {
    this.sql=sql;
    this.clock=clock;
    this.events=events;
    this.devices=devices;
    this.tasks=tasks;
  }

  public UUID round() {
    return sql.queryForObject("select session.current_round()", UUID.class);
  }

  public boolean enabled() { return !new UUID(0,0).equals(round()); }

  public List<Map<String,Object>> people() {
    return sql.queryForList("""
        select p.code,u.display_name as name,u.id,u.username from core.course_person p
        join core.app_user u on p.user_id=u.id where u.enabled
        order by case p.code when 'STUDENT' then 1 when 'STUDENT2' then 2 else 3 end,p.code
        """);
  }

  private void lock(UUID expected, HttpServletRequest q) {
    if (!Boolean.TRUE.equals(sql.queryForObject("select pg_try_advisory_xact_lock(80722026)",Boolean.class)))
      throw ApiException.conflict("BUSY","仍有操作在处理，请稍后重试");
    if (!enabled() || !round().equals(expected) || !devices.bound(q,expected))
      throw ApiException.conflict("ROUND_CHANGED","演示轮次或设备已变更，请重新登录");
  }

  @Transactional
  public UUID fresh(UUID expected, UUID user, HttpServletRequest q) {
    lock(expected,q);
    if (Boolean.TRUE.equals(sql.queryForObject("""
        select session.handoffs_pending() or exists
        (select 1 from core.notification where status='LEASED' and lease_until>now())
        """, Boolean.class)))
      throw ApiException.conflict("DELIVERY_PENDING","正在同步工单或发送通知，请稍后再开始");
    sql.queryForObject("select core.open_course(?,?,?)",UUID.class,expected,user,devices.deviceId(q));
    return sql.queryForObject("select user_id from core.course_person where code='STUDENT'",UUID.class);
  }

  @Transactional
  public void advance(UUID expected, UUID user, Instant previous, Instant target, HttpServletRequest q) {
    lock(expected,q);
    Instant now=clock.instant();
    if (!now.equals(previous) || !target.isAfter(now) || target.isAfter(now.plus(Duration.ofDays(14))))
      throw ApiException.conflict("CLOCK_CHANGED","请刷新时间，每次可向前推进最多 14 天");
    sql.update("update session.business_context set business_time=?,revision=revision+1 where singleton",
               Timestamp.from(target));
    // Same executor as scheduled jobs, in the same commit as the time change.
    for (UUID id : tasks.due()) tasks.run(id);
    events.audit(user,"CLOCK_ADVANCED","ROUND",expected,null,Map.of("time",previous.toString()),
        Map.of("time",target.toString(),"device",devices.deviceId(q)));
  }
}
